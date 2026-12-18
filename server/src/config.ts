export interface ServerConfig {
  port: number;
  /** Number of reverse proxies in front of the server. 0 means none. */
  trustProxyHops: number;
  /** Origins that may call the API from a browser. Empty means no CORS headers at all. */
  corsOrigins: string[];
  rateLimitWindowMs: number;
  /** Requests per window and client for every API route. */
  rateLimitMax: number;
  /** Requests per window and client for routes that change data. */
  writeLimitMax: number;
  logLevel: string;
  shutdownTimeoutMs: number;
}

type Env = Record<string, string | undefined>;

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${raw}"`);
  }
  return value;
}

function trustProxyHops(env: Env): number {
  const raw = env.TRUST_PROXY?.trim().toLowerCase();
  if (!raw || raw === 'false' || raw === '0') return 0;
  if (raw === 'true') {
    throw new Error('TRUST_PROXY must be a number of proxy hops such as 1, not true');
  }
  return integer(env, 'TRUST_PROXY', 0, 0, 10);
}

function corsOrigins(env: Env): string[] {
  const raw = env.CORS_ORIGINS?.trim();
  if (!raw) return [];
  return raw.split(',').map((entry) => {
    const text = entry.trim();
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new Error(`CORS_ORIGINS has an entry that is not an origin: "${text}". Use a form like https://dispatch.example.com`);
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== text) {
      throw new Error(`CORS_ORIGINS entries must be a bare http or https origin, got "${text}"`);
    }
    return url.origin;
  });
}

function logLevel(env: Env): string {
  const requested = env.LOG_LEVEL?.trim().toLowerCase();
  if (requested) {
    if (!LOG_LEVELS.includes(requested)) throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got "${requested}"`);
    return requested;
  }
  return env.NODE_ENV === 'test' || env.VITEST ? 'silent' : 'info';
}

/** Reads and checks the environment once, at start, so a typo fails there and not on the first request. */
export function loadConfig(env: Env = process.env): ServerConfig {
  return {
    port: integer(env, 'PORT', 4000, 1, 65535),
    trustProxyHops: trustProxyHops(env),
    corsOrigins: corsOrigins(env),
    rateLimitWindowMs: integer(env, 'RATE_LIMIT_WINDOW_SECONDS', 60, 1, 3600) * 1000,
    rateLimitMax: integer(env, 'RATE_LIMIT_MAX', 600, 1, 1_000_000),
    writeLimitMax: integer(env, 'RATE_LIMIT_WRITE_MAX', 120, 1, 1_000_000),
    logLevel: logLevel(env),
    shutdownTimeoutMs: integer(env, 'SHUTDOWN_TIMEOUT_MS', 10_000, 100, 120_000),
  };
}
