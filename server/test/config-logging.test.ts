import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { Writable } from 'node:stream';
import { loadConfig } from '../src/config.js';
import { cap, createLogger } from '../src/logger.js';
import { requestId } from '../src/http/request-id.js';

describe('server settings', () => {
  it('uses safe defaults: no proxy, no CORS, 600 requests a minute', () => {
    expect(loadConfig({})).toEqual({
      port: 4000,
      trustProxyHops: 0,
      corsOrigins: [],
      rateLimitWindowMs: 60_000,
      rateLimitMax: 600,
      writeLimitMax: 120,
      logLevel: 'info',
      shutdownTimeoutMs: 10_000,
    });
  });

  it('is quiet under test', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).logLevel).toBe('silent');
    expect(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'debug' }).logLevel).toBe('debug');
  });

  it('reads the proxy hop count and the CORS origin list', () => {
    const config = loadConfig({ TRUST_PROXY: '2', CORS_ORIGINS: 'https://a.example, http://localhost:5173' });
    expect(config.trustProxyHops).toBe(2);
    expect(config.corsOrigins).toEqual(['https://a.example', 'http://localhost:5173']);
    expect(loadConfig({ TRUST_PROXY: 'false' }).trustProxyHops).toBe(0);
  });

  it.each([
    [{ TRUST_PROXY: 'true' }, /not true/],
    [{ TRUST_PROXY: 'many' }, /TRUST_PROXY/],
    [{ PORT: '70000' }, /PORT/],
    [{ PORT: 'abc' }, /PORT/],
    [{ CORS_ORIGINS: '*' }, /CORS_ORIGINS/],
    [{ CORS_ORIGINS: 'null' }, /CORS_ORIGINS/],
    [{ CORS_ORIGINS: 'https://a.example/path' }, /bare/],
    [{ CORS_ORIGINS: 'ftp://a.example' }, /bare/],
    [{ LOG_LEVEL: 'loud' }, /LOG_LEVEL/],
    [{ RATE_LIMIT_MAX: '0' }, /RATE_LIMIT_MAX/],
  ])('rejects %j at start', (env, message) => {
    expect(() => loadConfig(env)).toThrow(message);
  });
});

describe('logger', () => {
  function capture() {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _enc, done) { lines.push(String(chunk)); done(); } });
    return { lines, logger: createLogger('info', stream) };
  }

  it('writes one JSON object per line with a time and the service name', () => {
    const { lines, logger } = capture();
    logger.info({ event: 'startup' }, 'listening');
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({ level: 30, service: 'logiroute-api', event: 'startup', msg: 'listening' });
    expect(entry.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('redacts credentials, cookies, tokens and secrets', () => {
    const { lines, logger } = capture();
    logger.info({
      req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1', 'x-api-key': 'k1' } },
      res: { headers: { 'set-cookie': ['sid=2'] } },
      body: { password: 'hunter2', token: 't0k', nested: { secret: 's3' } },
      password: 'top',
    }, 'sample');
    const text = lines.join('');
    for (const secret of ['Bearer abc', 'sid=1', 'sid=2', 'k1', 'hunter2', 't0k', 's3', '"top"']) expect(text).not.toContain(secret);
    expect(JSON.parse(text).body.password).toBe('[Redacted]');
  });

  it('keeps a line break in user text from starting a new log line, and caps its length', () => {
    const { lines, logger } = capture();
    logger.info({ url: cap('/a\n{"level":60,"msg":"fake"}') }, 'x');
    expect(lines).toHaveLength(1);
    expect(lines[0].trimEnd().split('\n')).toHaveLength(1);
    expect(cap('x'.repeat(500))).toHaveLength(203);
  });
});

describe('request ids', () => {
  const app = express().use(requestId).get('/', (_req, res) => { res.json({ id: res.locals.requestId }); });

  it('makes an id when none is sent and echoes it in the header', async () => {
    const res = await request(app).get('/');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.id).toBe(res.headers['x-request-id']);
  });

  it('keeps a plain id from the caller', async () => {
    const res = await request(app).get('/').set('X-Request-Id', 'trace-123.abc_9');
    expect(res.headers['x-request-id']).toBe('trace-123.abc_9');
  });

  it.each(['bad id with spaces', 'a'.repeat(65), 'semi;colon', '<script>'])('replaces the unusable id %s', async (incoming) => {
    const res = await request(app).get('/').set('X-Request-Id', incoming);
    expect(res.headers['x-request-id']).not.toBe(incoming);
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
