import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { createLogger } from '../src/logger.js';

let context: AppContext;
let lines: string[];
const entries = () => lines.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const api = () => request(context.app);

beforeEach(() => {
  lines = [];
  const stream = new Writable({ write(chunk, _enc, done) { lines.push(String(chunk)); done(); } });
  context = createApp(':memory:', true, { logger: createLogger('info', stream) });
});
afterEach(() => { vi.restoreAllMocks(); context.db.close(); });

describe('request logs', () => {
  it('writes one structured line per request with the request id, method, path, status and time', async () => {
    const res = await api().get('/api/vehicles');
    const [line] = entries();
    expect(entries()).toHaveLength(1);
    expect(line).toMatchObject({ level: 30, service: 'logiroute-api', req: { method: 'GET', url: '/api/vehicles' }, res: { statusCode: 200 } });
    expect(line.req.id).toBe(res.headers['x-request-id']);
    expect(typeof line.responseTime).toBe('number');
  });

  it('uses the caller\'s request id in the header, the log and the problem body', async () => {
    const res = await api().get('/api/nothing').set('X-Request-Id', 'client-abc-1');
    expect(res.headers['x-request-id']).toBe('client-abc-1');
    expect(res.body.instance).toBe('urn:request:client-abc-1');
    expect(entries()[0].req.id).toBe('client-abc-1');
  });

  it('puts the request id in the problem instance only as a urn, and generates one when none is sent', async () => {
    const res = await api().get('/api/nothing');
    expect(res.body.instance).toBe(`urn:request:${res.headers['x-request-id']}`);
  });

  it('never logs authorization headers, cookies or secrets', async () => {
    await api().get('/api/vehicles').set('Authorization', 'Bearer super-secret-token').set('Cookie', 'session=abc123').set('X-Api-Key', 'key-777');
    await api().post('/api/deliveries').send({ destination_address: 'x', dropoff_lat: 1, dropoff_lng: 1, password: 'hunter2' });
    const text = lines.join('');
    for (const secret of ['super-secret-token', 'abc123', 'key-777', 'hunter2']) expect(text).not.toContain(secret);
  });

  it('logs a refused request as a warning with the reason, so denials and validation failures can be found', async () => {
    await api().post('/api/deliveries').send({ destination_address: '', dropoff_lat: 1, dropoff_lng: 1 });
    await api().get('/api/vehicles/%27%20OR%201%3D1');
    const [validation, badId] = entries();
    expect(validation).toMatchObject({ level: 40, res: { statusCode: 400 }, problem: { status: 400 } });
    expect(validation.problem.detail).toMatch(/Destination address/);
    expect(badId).toMatchObject({ level: 40, problem: { status: 400 } });
  });

  it('logs a server error with its cause at error level while the response stays generic', async () => {
    vi.spyOn(context.db, 'prepare').mockImplementation(() => { throw new Error('SQLITE_BUSY: C:\\private\\fleet.db'); });
    const res = await api().get('/api/vehicles');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/SQLITE|private/);
    const logged = entries();
    expect(logged.some((line) => line.level === 50 && String(line.err?.message ?? '').includes('SQLITE_BUSY'))).toBe(true);
    expect(logged.at(-1)).toMatchObject({ level: 50, res: { statusCode: 500 } });
  });

  it('caps a long address and keeps a line break in it from splitting the line', async () => {
    await api().get(`/api/vehicles/a?x=${'y'.repeat(600)}`);
    await api().get('/api/vehicles/a%0A%7B%22level%22%3A60%7D');
    const all = entries();
    expect(all).toHaveLength(2);
    expect(all[0].req.url.length).toBeLessThanOrEqual(203);
    expect(lines.join('').split('\n').filter(Boolean)).toHaveLength(2);
  });

  it('does not log health checks', async () => {
    await api().get('/api/health');
    expect(entries()).toHaveLength(0);
  });
});

describe('server source', () => {
  it('has no console calls, so everything goes through the logger', () => {
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
    });
    const offenders = walk(path.resolve(import.meta.dirname, '../src')).filter((file) => /\bconsole\.\w+/.test(fs.readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
