import { createApp } from './app.js';
import { loadConfig, type ServerConfig } from './config.js';
import { createLogger } from './logger.js';

let config: ServerConfig;
try {
  config = loadConfig();
} catch (error) {
  process.stderr.write(`${JSON.stringify({ level: 'fatal', service: 'logiroute-api', msg: error instanceof Error ? error.message : 'Invalid configuration' })}\n`);
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { app } = createApp(undefined, true, { config, logger });

app.listen(config.port, () => {
  logger.info({ event: 'startup', port: config.port, trustProxyHops: config.trustProxyHops, corsOrigins: config.corsOrigins.length }, 'listening');
});
