import pino, { type DestinationStream, type Logger } from 'pino';

const SECRET_KEYS = ['password', 'passwd', 'token', 'secret', 'authorization', 'cookie', 'apiKey', 'databaseUrl'];

/** Values that must never reach a log line, at the top level or up to two levels down. */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  ...SECRET_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
];

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: 'logiroute-api' },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACTED_PATHS, censor: '[Redacted]' },
    },
    destination,
  );
}

/** Keeps one user-supplied value from filling a log line. */
export function cap(value: unknown, max = 200): string {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
