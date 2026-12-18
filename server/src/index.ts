import { createApp } from './app.js';
import { loadConfig, type ServerConfig } from './config.js';
import { createLogger } from './logger.js';
import { createShutdown } from './lifecycle.js';

let config: ServerConfig;
try {
  config = loadConfig();
} catch (error) {
  process.stderr.write(`${JSON.stringify({ level: 'fatal', service: 'logiroute-api', msg: error instanceof Error ? error.message : 'Invalid configuration' })}\n`);
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { app, db, state } = createApp(undefined, true, { config, logger });

const server = app.listen(config.port, () => {
  logger.info({ event: 'startup', port: config.port, trustProxyHops: config.trustProxyHops, corsOrigins: config.corsOrigins.length }, 'listening');
});

const shutdown = createShutdown({
  server,
  markNotReady: () => { state.shuttingDown = true; },
  closeDatabase: () => db.close(),
  logger,
  timeoutMs: config.shutdownTimeoutMs,
  exit: (code) => process.exit(code),
});

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
