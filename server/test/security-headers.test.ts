import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createApp, CONTENT_SECURITY_POLICY, type AppContext } from '../src/app.js';

const open: AppContext[] = [];
const make = (config: Parameters<typeof createApp>[2] = {}) => {
  const context = createApp(':memory:', true, config);
  open.push(context);
  return context;
};
afterEach(() => { while (open.length) open.pop()!.db.close(); });

describe('response headers', () => {
  let app: AppContext['app'];
  beforeEach(() => { app = make().app; });

  it('sets the security headers on API responses', async () => {
    const res = await request(app).get('/api/vehicles');
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('sets the same headers on errors', async () => {
    const res = await request(app).get('/api/nothing');
    expect(res.status).toBe(404);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('tells caches not to keep API responses, errors included', async () => {
    for (const url of ['/api/vehicles', '/api/health', '/api/metrics', '/api/nothing']) {
      expect((await request(app).get(url)).headers['cache-control']).toBe('no-store');
    }
    const created = await request(app).post('/api/deliveries').send({ destination_address: '', dropoff_lat: 1, dropoff_lng: 1 });
    expect(created.headers['cache-control']).toBe('no-store');
  });

  it('sends a Content-Security-Policy with no external source', async () => {
    const policy = (await request(app).get('/api/vehicles')).headers['content-security-policy'];
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toMatch(/https?:|\*|unsafe-eval/);
  });

  it('uses the same sources as the policy in the Pages build', () => {
    const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../client/localBuild.ts'), 'utf8');
    const pages = /LOCAL_CSP\s*=\s*"([^"]+)"/.exec(source)?.[1];
    expect(pages).toBeDefined();
    const wanted = Object.fromEntries(pages!.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values];
    }));
    for (const [directive, values] of Object.entries(wanted)) {
      expect(CONTENT_SECURITY_POLICY[directive as keyof typeof CONTENT_SECURITY_POLICY], directive).toEqual(values);
    }
  });
});

describe('CORS', () => {
  it('sends no CORS headers by default, whatever the Origin', async () => {
    const { app } = make();
    const res = await request(app).get('/api/vehicles').set('Origin', 'https://evil.test');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    const preflight = await request(app).options('/api/deliveries').set('Origin', 'https://evil.test').set('Access-Control-Request-Method', 'POST');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows only the origins that are listed, and never reflects others or null', async () => {
    const { app } = make({ config: { corsOrigins: ['https://dispatch.example'] } });
    const allowed = await request(app).get('/api/vehicles').set('Origin', 'https://dispatch.example');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://dispatch.example');
    expect(allowed.headers.vary).toMatch(/Origin/);
    for (const origin of ['https://evil.test', 'null', 'https://dispatch.example.evil.test']) {
      const res = await request(app).get('/api/vehicles').set('Origin', origin);
      expect(res.headers['access-control-allow-origin'], origin).toBeUndefined();
    }
    expect((await request(app).get('/api/vehicles').set('Origin', 'https://dispatch.example')).headers['access-control-allow-credentials']).toBeUndefined();
  });
});

describe('proxy trust', () => {
  it('does not trust proxies unless a hop count is set', () => {
    const { app } = make();
    expect(app.get('trust proxy')).toBeFalsy();
  });

  it('trusts exactly the configured number of hops, never everything', () => {
    const { app } = make({ config: { trustProxyHops: 1 } });
    expect(app.get('trust proxy')).toBe(1);
  });
});
