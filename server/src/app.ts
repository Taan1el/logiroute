import express, { Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { rateLimit } from 'express-rate-limit';
import type { Logger } from 'pino';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from './db/database.js';
import { initializeSchema } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { createApiRouter } from './routes/api.routes.js';
import { loadConfig, type ServerConfig } from './config.js';
import { cap, createLogger } from './logger.js';
import { requestId } from './http/request-id.js';
import { sendProblem } from './http/problem.js';

/** Largest legitimate request is a delivery with a 200 character address, well under 1 KB. */
export const JSON_BODY_LIMIT = '16kb';

/** Same sources as the Content-Security-Policy of the Pages build, plus the framing and plugin bans that only a header can carry. */
export const CONTENT_SECURITY_POLICY = {
  'default-src': ["'self'"],
  'connect-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'style-src': ["'self'", "'unsafe-inline'"],
  'font-src': ["'self'"],
  'script-src': ["'self'"],
  'base-uri': ["'self'"],
  'form-action': ["'none'"],
  'object-src': ["'none'"],
  'frame-ancestors': ["'none'"],
};

const HEALTH_PATHS = new Set(['/livez', '/readyz', '/api/health']);

export interface AppOptions {
  config?: Partial<ServerConfig>;
  logger?: Logger;
}

/** What the health endpoints and the shutdown handler share. */
export interface ServerState {
  shuttingDown: boolean;
}

export interface AppContext {
  app: Express;
  db: DatabaseSync;
  state: ServerState;
  logger: Logger;
}

/** Finds the built client: CLIENT_DIST, then next to the sources, then next to the compiled output. */
function findClientDist(): string | null {
  const here = import.meta.dirname;
  const candidates = [
    process.env.CLIENT_DIST ? path.resolve(process.env.CLIENT_DIST) : '',
    path.resolve(here, '../../client/dist'),
    path.resolve(here, '../../../../client/dist'),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? null;
}

function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

/** Turns an error that reached the end of the chain into a problem response without leaking its details. */
export function handleError(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const type = typeof err === 'object' && err !== null ? (err as { type?: unknown }).type : undefined;
  if (type === 'entity.too.large') {
    sendProblem(res, 413, `The request body is larger than ${JSON_BODY_LIMIT}. Send less data.`, { error: 'Payload Too Large' });
  } else if (type === 'entity.parse.failed') {
    sendProblem(res, 400, 'The request body is not valid JSON. Send one JSON object.', { error: 'Invalid JSON body' });
  } else if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    sendProblem(res, 415, 'The request body uses an encoding this server does not read. Send UTF-8 JSON.', { error: 'Unsupported Media Type' });
  } else if (typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 400) {
    sendProblem(res, 400, 'The request could not be read. Check the address and the body.', { error: 'Bad Request' });
  } else {
    req.log?.error({ err }, 'unhandled error');
    sendProblem(res, 500, 'The server could not complete the request. Try again, and report it if it keeps happening.', { error: 'Internal Server Error' });
  }
}

export function createApp(dbPath?: string, shouldSeed = true, options: AppOptions = {}): AppContext {
  const config: ServerConfig = { ...loadConfig(), ...options.config };
  const logger = options.logger ?? createLogger(config.logLevel);

  const state: ServerState = { shuttingDown: false };
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxyHops > 0) app.set('trust proxy', config.trustProxyHops);

  const db = createDatabase(dbPath);
  initializeSchema(db);
  if (shouldSeed) {
    seedDatabase(db);
  }

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id ?? '',
      autoLogging: { ignore: (req) => HEALTH_PATHS.has((req.url ?? '').split('?')[0]) },
      customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      customProps: (_req, res) => {
        const problem = (res as unknown as Response).locals?.problem;
        return problem ? { problem: { status: problem.status, detail: cap(problem.detail) } } : {};
      },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: cap(req.url), remoteAddress: req.remoteAddress }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: CONTENT_SECURITY_POLICY },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      hsts: { maxAge: 31536000, includeSubDomains: true },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // Once shutdown starts, tell keep-alive clients to open a new connection elsewhere.
    if (state.shuttingDown) res.setHeader('Connection', 'close');
    next();
  });

  // Liveness has no dependencies; readiness checks the database and goes unready first on shutdown.
  app.get('/livez', noStore, (_req, res) => {
    res.json({ status: 'alive' });
  });
  app.get('/readyz', noStore, (_req, res) => {
    if (state.shuttingDown) {
      res.status(503).json({ status: 'shutting_down' });
      return;
    }
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ready' });
    } catch (err) {
      res.req.log?.error({ err }, 'database check failed');
      res.status(503).json({ status: 'database_unavailable' });
    }
  });

  // Browsers get no cross-origin access unless CORS_ORIGINS lists their origin.
  if (config.corsOrigins.length > 0) {
    app.use(
      '/api',
      cors({
        origin: config.corsOrigins,
        methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'If-Match', 'X-Request-Id'],
        exposedHeaders: ['ETag', 'X-Request-Id', 'Retry-After'],
        maxAge: 600,
      }),
    );
  }

  const tooManyRequests = (req: Request, res: Response): void => {
    const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const seconds = Math.max(1, Math.ceil(((resetTime?.getTime() ?? Date.now() + config.rateLimitWindowMs) - Date.now()) / 1000));
    sendProblem(res, 429, `Too many requests. Wait ${seconds} seconds and try again.`, { error: 'Too many requests', headers: { 'Retry-After': String(seconds) } });
  };
  const apiLimiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: config.rateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: tooManyRequests,
  });
  const writeLimiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: config.writeLimitMax,
    standardHeaders: false,
    legacyHeaders: false,
    skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
    handler: tooManyRequests,
  });

  app.use('/api', noStore, apiLimiter, writeLimiter);
  app.use('/api', (req, res, next) => {
    // req.is is null when there is no body at all, and false when the body is not JSON.
    const empty = req.headers['content-length'] === '0';
    if (!empty && req.is('application/json') === false) {
      sendProblem(res, 415, 'Send the body as JSON with the header Content-Type: application/json.', { error: 'Unsupported Media Type' });
      return;
    }
    next();
  });
  app.use('/api', express.json({ limit: JSON_BODY_LIMIT }));

  app.use('/api', createApiRouter(db));
  app.use('/api', (_req, res) => {
    sendProblem(res, 404, 'Not found');
  });

  const clientDist = findClientDist();
  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use((_req, res) => {
    sendProblem(res, 404, 'Not found');
  });
  app.use(handleError);

  return { app, db, state, logger };
}
