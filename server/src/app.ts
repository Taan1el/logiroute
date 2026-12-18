import express, { Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from './db/database.js';
import { initializeSchema } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { createApiRouter } from './routes/api.routes.js';
import { sendProblem } from './http/problem.js';

/** Largest legitimate request is a delivery with a 200 character address, well under 1 KB. */
export const JSON_BODY_LIMIT = '16kb';

export interface AppContext {
  app: Express;
  db: DatabaseSync;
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

/** Turns an error that reached the end of the chain into a problem response without leaking its details. */
export function handleError(err: unknown, _req: Request, res: Response, next: NextFunction): void {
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
    console.error('Unhandled server error:', err);
    sendProblem(res, 500, 'The server could not complete the request. Try again, and report it if it keeps happening.', { error: 'Internal Server Error' });
  }
}

export function createApp(dbPath?: string, shouldSeed = true): AppContext {
  const app = express();
  app.use(cors());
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

  const db = createDatabase(dbPath);
  initializeSchema(db);
  if (shouldSeed) {
    seedDatabase(db);
  }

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

  return { app, db };
}
