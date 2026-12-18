import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';

let context: AppContext;
beforeEach(() => { context = createApp(':memory:', true); });
afterEach(() => { context.db.close(); });
const api = () => request(context.app);

const delivery = { destination_address: 'Endla 45, Tallinn', dropoff_lat: 59.427, dropoff_lng: 24.724 };
const geofence = { name: 'Zone', center_lat: 59.43, center_lng: 24.76, radius_meters: 100 };

describe('request bodies', () => {
  it.each([
    ['post', '/api/deliveries', delivery],
    ['post', '/api/geofences', geofence],
    ['post', '/api/telemetry/ingest', { vehicle_id: 'x', lat: 59.4, lng: 24.7 }],
    ['patch', '/api/vehicles/some-id/status', { status: 'idle' }],
    ['patch', '/api/deliveries/some-id/status', { status: 'dispatched' }],
    ['post', '/api/deliveries/some-id/assign', { vehicle_id: 'x' }],
  ] as const)('%s %s rejects a field it does not take', async (method, url, body) => {
    const res = await api()[method](url).send({ ...body, is_admin: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Unknown field: is_admin/);
    expect(res.body.error).toMatch(/Allowed:/);
  });

  it('rejects a list or a bare value where an object is expected', async () => {
    expect((await api().post('/api/deliveries').send([delivery])).body.error).toBe('The request body must be a JSON object.');
    expect((await api().post('/api/deliveries').set('Content-Type', 'application/json').send('"text"')).status).toBe(400);
  });

  it('rejects an object or list where a single value belongs', async () => {
    for (const bad of [{ a: 1 }, [1, 2], ['x']]) {
      const res = await api().post('/api/deliveries').send({ ...delivery, destination_address: bad });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/destination_address must be a single value/);
    }
  });

  it('caps text fields', async () => {
    expect((await api().post('/api/deliveries').send({ ...delivery, destination_address: 'a'.repeat(200) })).status).toBe(201);
    const long = await api().post('/api/deliveries').send({ ...delivery, destination_address: 'a'.repeat(201) });
    expect(long.status).toBe(400);
    expect(long.body.error).toBe('destination_address must be at most 200 characters.');
    expect((await api().post('/api/geofences').send({ ...geofence, name: 'n'.repeat(81) })).status).toBe(400);
    expect((await api().post('/api/telemetry/ingest').send({ vehicle_id: 'v'.repeat(65), lat: 1, lng: 1 })).status).toBe(400);
    expect((await api().patch('/api/deliveries/some-id/status').send({ status: 's'.repeat(33) })).status).toBe(400);
  });

  it('checks the geofence fields the shared rules leave open', async () => {
    expect((await api().post('/api/geofences').send({ ...geofence, color: '#10b981', alert_on_enter: false, alert_on_exit: true })).status).toBe(201);
    for (const bad of [{ color: 'red' }, { color: '#12' }, { color: 'url(javascript:1)' }, { alert_on_enter: 'yes' }, { alert_on_exit: 1 }]) {
      const res = await api().post('/api/geofences').send({ ...geofence, ...bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('still reports a missing field with the message each route already had', async () => {
    expect((await api().patch('/api/deliveries/some-id/status').send({})).body.error).toBe('status is required');
    expect((await api().post('/api/deliveries/some-id/assign').send({})).body.error).toBe('vehicle_id is required');
    expect((await api().patch('/api/vehicles/some-id/status').send({})).body.error).toMatch(/Invalid status/);
  });
});

describe('query strings', () => {
  it.each(['/api/vehicles', '/api/vehicles/some-id', '/api/geofences', '/api/deliveries/some-id', '/api/metrics'])('%s takes no query parameters', async (url) => {
    const res = await api().get(`${url}?debug=1`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Unknown query parameter: debug/);
  });

  it('lists what the other routes take', async () => {
    expect((await api().get('/api/deliveries?sort=asc')).body.error).toMatch(/Allowed: status/);
    expect((await api().get('/api/alerts?page=2')).body.error).toMatch(/Allowed: limit/);
    expect((await api().get('/api/vehicles/some-id/pings?after=1')).body.error).toMatch(/Allowed: limit, before/);
  });

  it('rejects a repeated or nested value', async () => {
    expect((await api().get('/api/deliveries?status=pending&status=completed')).status).toBe(400);
    expect((await api().get('/api/alerts?limit[a]=1')).status).toBe(400);
  });

  it('keeps accepting the documented query parameters', async () => {
    expect((await api().get('/api/deliveries?status=pending')).status).toBe(200);
    expect((await api().get('/api/alerts?limit=2')).body.data.length).toBeLessThanOrEqual(2);
  });
});

describe('ids in the address', () => {
  it.each(["'; DROP TABLE vehicles;--", 'a b', 'a'.repeat(65), '%00', '<script>'])('refuses the id %s', async (id) => {
    for (const url of [`/api/vehicles/${encodeURIComponent(id)}`, `/api/deliveries/${encodeURIComponent(id)}`, `/api/vehicles/${encodeURIComponent(id)}/pings`]) {
      const res = await api().get(url);
      expect(res.status, url).toBe(400);
      expect(res.body.error).toMatch(/letters, digits/);
    }
    expect((await api().patch(`/api/deliveries/${encodeURIComponent(id)}/status`).send({ status: 'dispatched' })).status).toBe(400);
  });

  it('still answers 404 for a well formed id that does not exist', async () => {
    expect((await api().get('/api/vehicles/00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await api().get('/api/deliveries/missing_1.2:3-4')).status).toBe(404);
  });
});

describe('SQL', () => {
  const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(full) : full.endsWith('.ts') ? [full] : [];
  });

  it('puts no request value into a statement: every prepare or exec template has only fixed pieces', () => {
    // Interpolations that are fixed text chosen by the code itself.
    const allowed = ['cursorClause', 'version + 1'];
    const found: string[] = [];
    for (const file of sources(path.resolve(import.meta.dirname, '../src'))) {
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(/(?:prepare|exec)\(\s*`([^`]*)`/g)) {
        for (const part of match[1].matchAll(/\$\{([^}]*)\}/g)) {
          if (!allowed.includes(part[1].trim())) found.push(`${path.basename(file)}: ${part[1]}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('keeps a quote in a value as data', async () => {
    const res = await api().post('/api/deliveries').send({ ...delivery, destination_address: "x'); DROP TABLE vehicles;--" });
    expect(res.status).toBe(201);
    expect((await api().get('/api/vehicles')).body.data.length).toBeGreaterThan(0);
  });
});
