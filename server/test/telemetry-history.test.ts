import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { initializeSchema } from '../src/db/schema.js';

describe('vehicle telemetry history', () => {
  let context: AppContext;
  let vehicleId: string;
  let otherId: string;
  const timestamp = '2026-01-01T12:00:00.000Z';
  const api = () => request(context.app);
  const url = () => `/api/vehicles/${vehicleId}/pings`;
  const insert = (id: string, time = timestamp, vehicle = vehicleId) => {
    context.db.prepare(`INSERT INTO telemetry_pings
      (id, vehicle_id, lat, lng, speed_kmh, battery_percent, heading_deg, created_at)
      VALUES (?, ?, 59.43, 24.75, 30, 80, 120, ?)`).run(id, vehicle, time);
  };

  beforeEach(() => {
    context = createApp(':memory:', true);
    const vehicles = context.db.prepare('SELECT id FROM vehicles ORDER BY id').all() as { id: string }[];
    [vehicleId, otherId] = vehicles.map((v) => v.id);
    context.db.exec('DELETE FROM telemetry_pings');
  });
  afterEach(() => { vi.restoreAllMocks(); context.db.close(); });

  it('returns an empty page for an existing vehicle without reports', async () => {
    const response = await api().get(url());
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { items: [], next_cursor: null } });
  });

  it('returns 404 for a missing vehicle', async () => {
    const response = await api().get('/api/vehicles/missing/pings');
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ success: false, error: 'Vehicle not found: missing' });
  });

  it('reads committed telemetry with its complete stored values', async () => {
    const report = { vehicle_id: vehicleId, lat: 59.44, lng: 24.76, speed_kmh: 22, battery_percent: 77, heading_deg: 91 };
    expect((await api().post('/api/telemetry/ingest').send(report)).status).toBe(200);
    const response = await api().get(url());
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ items: [{ ...report, id: expect.any(String), created_at: expect.any(String) }], next_cursor: null });
  });

  it('pages newest first with a stable ID tie-breaker and vehicle isolation', async () => {
    insert('a'); insert('c'); insert('b');
    insert('old', '2025-12-31T23:59:59.000Z');
    insert('foreign', '2027-01-01T00:00:00.000Z', otherId);
    const first = await api().get(url()).query({ limit: 2 });
    expect(first.status).toBe(200);
    expect(first.body.data.items.map((p: { id: string }) => p.id)).toEqual(['c', 'b']);
    expect(first.body.data.next_cursor).toBe('b');
    insert('new', '2026-01-02T00:00:00.000Z');
    const second = await api().get(url()).query({ limit: 2, before: first.body.data.next_cursor });
    expect(second.status).toBe(200);
    expect(second.body.data.items.map((p: { id: string }) => p.id)).toEqual(['a', 'old']);
    expect(second.body.data.next_cursor).toBeNull();
    const end = await api().get(url()).query({ before: 'old' });
    expect(end.body.data).toEqual({ items: [], next_cursor: null });
  });

  it('defaults to 50 reports and supports a maximum page of 200', async () => {
    for (let i = 0; i < 201; i++) insert(`ping-${String(i).padStart(3, '0')}`);
    const first = await api().get(url());
    expect(first.body.data.items).toHaveLength(50);
    expect(first.body.data.next_cursor).toBe('ping-151');
    const max = await api().get(url()).query({ limit: 200 });
    expect(max.body.data.items).toHaveLength(200);
    expect(max.body.data.next_cursor).toBe('ping-001');
    const last = await api().get(url()).query({ limit: 1, before: 'ping-001' });
    expect(last.body.data.items.map((p: { id: string }) => p.id)).toEqual(['ping-000']);
    expect(last.body.data.next_cursor).toBeNull();
  });

  it.each(['', '0', '-1', '201', '1.5', '1e2', '0x10', 'NaN', 'Infinity', ' 2 ', '2x', '9007199254740993'])('rejects invalid limit %j', async (limit) => {
    const response = await api().get(url()).query({ limit });
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
  });

  it.each(['limit=1&limit=2', 'limit[value]=2', 'before=a&before=b', 'before[value]=a', 'before=', `before=${'a'.repeat(129)}`])('rejects malformed query %s', async (query) => {
    expect((await api().get(`${url()}?${query}`)).status).toBe(400);
  });

  it.each(['missing', "' OR 1=1 --", 'foreign'])('rejects unknown or foreign cursor %s', async (before) => {
    insert('foreign', timestamp, otherId);
    const response = await api().get(url()).query({ before });
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ success: false, error: 'Invalid ping cursor for this vehicle' });
  });

  it('returns a safe server error if history storage is unavailable', async () => {
    context.db.exec('DROP TABLE telemetry_pings');
    const response = await api().get(url());
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ success: false, error: 'Internal Server Error' });
  });

  it('adds the history index to an existing database without losing reports', async () => {
    insert('existing');
    context.db.exec('DROP INDEX idx_telemetry_vehicle_cursor');
    // A database from before schema versions were tracked reports version 0.
    context.db.exec('PRAGMA user_version = 0');
    initializeSchema(context.db);
    initializeSchema(context.db);
    const response = await api().get(url());
    expect(response.status).toBe(200);
    expect(response.body.data.items.map((p: { id: string }) => p.id)).toEqual(['existing']);
    const plan = context.db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM telemetry_pings
      WHERE vehicle_id = ? AND (created_at, id) < (?, ?)
      ORDER BY created_at DESC, id DESC LIMIT 51`).all(vehicleId, timestamp, 'existing');
    expect(plan.some((row) => String(row.detail).includes('idx_telemetry_vehicle_cursor'))).toBe(true);
    expect(plan.some((row) => String(row.detail).includes('TEMP B-TREE'))).toBe(false);
  });
});
