import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';

const open: AppContext[] = [];
const make = (config: NonNullable<Parameters<typeof createApp>[2]>['config']) => {
  const context = createApp(':memory:', true, { config });
  open.push(context);
  return context.app;
};
afterEach(() => { vi.restoreAllMocks(); while (open.length) open.pop()!.db.close(); });

describe('rate limits', () => {
  it('answers 429 as a problem with Retry-After once the API limit is used up', async () => {
    const app = make({ rateLimitMax: 3 });
    for (let i = 0; i < 3; i += 1) expect((await request(app).get('/api/vehicles')).status).toBe(200);
    const res = await request(app).get('/api/vehicles');
    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(res.body).toMatchObject({ status: 429, title: 'Too Many Requests', success: false, error: 'Too many requests' });
    expect(res.body.detail).toContain(res.headers['retry-after']);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('limits routes that change data on their own, tighter count, while reads still work', async () => {
    const app = make({ writeLimitMax: 2 });
    const body = { vehicle_id: 'none', lat: 59.4, lng: 24.7 };
    expect((await request(app).post('/api/telemetry/ingest').send(body)).status).toBe(404);
    expect((await request(app).post('/api/telemetry/ingest').send(body)).status).toBe(404);
    const third = await request(app).post('/api/telemetry/ingest').send(body);
    expect(third.status).toBe(429);
    expect(third.headers['retry-after']).toBeDefined();
    expect((await request(app).patch('/api/deliveries/x/status').send({ status: 'dispatched' })).status).toBe(429);
    expect((await request(app).get('/api/vehicles')).status).toBe(200);
  });

  it('counts each client address on its own, behind the configured proxy', async () => {
    const app = make({ rateLimitMax: 1, trustProxyHops: 1 });
    expect((await request(app).get('/api/vehicles').set('X-Forwarded-For', '203.0.113.5')).status).toBe(200);
    expect((await request(app).get('/api/vehicles').set('X-Forwarded-For', '203.0.113.5')).status).toBe(429);
    expect((await request(app).get('/api/vehicles').set('X-Forwarded-For', '203.0.113.6')).status).toBe(200);
  });

  it('does not let a caller pick its own address when no proxy is configured', async () => {
    // The limiter warns, by design, about a forwarded header it will not trust.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = make({ rateLimitMax: 1 });
    expect((await request(app).get('/api/vehicles').set('X-Forwarded-For', '203.0.113.5')).status).toBe(200);
    expect((await request(app).get('/api/vehicles').set('X-Forwarded-For', '203.0.113.6')).status).toBe(429);
  });

  it('leaves the default limits far above what the console sends', async () => {
    const app = make({});
    for (let i = 0; i < 40; i += 1) expect((await request(app).get('/api/metrics')).status).toBe(200);
  });
});
