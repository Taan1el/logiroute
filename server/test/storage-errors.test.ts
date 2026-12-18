import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';

describe('API storage error classification', () => {
  let context: AppContext;
  beforeEach(() => { context = createApp(':memory:', true); });
  afterEach(() => { vi.restoreAllMocks(); context.db.close(); });

  const routes = [
    ['get', '/api/deliveries', undefined],
    ['get', '/api/deliveries/example', undefined],
    ['post', '/api/deliveries', { destination_address: 'Stop', dropoff_lat: 59.43, dropoff_lng: 24.76 }],
    ['patch', '/api/deliveries/example/status', { status: 'dispatched' }],
    ['post', '/api/deliveries/example/assign', { vehicle_id: 'example' }],
    ['post', '/api/telemetry/ingest', { vehicle_id: 'example', lat: 59.43, lng: 24.76 }],
    ['get', '/api/alerts', undefined],
    ['get', '/api/metrics', undefined],
    ['get', '/api/vehicles', undefined],
    ['get', '/api/vehicles/example', undefined],
    ['get', '/api/vehicles/example/pings', undefined],
    ['patch', '/api/vehicles/example/status', { status: 'idle' }],
    ['get', '/api/geofences', undefined],
    ['post', '/api/geofences', { name: 'Zone', center_lat: 59.43, center_lng: 24.76, radius_meters: 100 }],
  ] as const;

  describe.each([
    ['database details', new Error('SQLITE_ERROR: private database path')],
    ['delivery-like message', new Error('Delivery not found: internal storage index')],
    ['vehicle-like message', new Error('Vehicle not found: internal storage index')],
    ['untrusted status', { status: 400, message: 'private database path' }],
    ['null exception', null],
  ])('%s', (_label, error) => {
    it.each(routes)('%s %s returns a fixed server error', async (method, url, body) => {
      vi.spyOn(context.db, 'prepare').mockImplementation(() => { throw error; });
      const response = await request(context.app)[method](url).send(body);
      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({ success: false, error: 'Internal Server Error' });
    });
  });
});
