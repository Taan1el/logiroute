import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpApi } from '../services/api';

const problem = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json; charset=utf-8' } });

afterEach(() => vi.unstubAllGlobals());

describe('HTTP client and application/problem+json', () => {
  it('shows the error text from a problem response, as it did from the older error body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => problem(400, {
      type: 'about:blank', title: 'Bad Request', status: 400, detail: 'Vehicle is in maintenance', success: false, error: 'Vehicle is in maintenance',
    })));
    await expect(httpApi.assignVehicle('d1', 'v1')).rejects.toThrow('Vehicle is in maintenance');
  });

  it('falls back to detail, then title, when a problem has no error field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => problem(412, { type: 'about:blank', title: 'Precondition Failed', status: 412, detail: 'This record changed after you loaded it.' })));
    await expect(httpApi.updateDeliveryStatus('d1', 'in_transit')).rejects.toThrow('This record changed after you loaded it.');
    vi.stubGlobal('fetch', vi.fn(async () => problem(429, { title: 'Too Many Requests', status: 429 })));
    await expect(httpApi.createDelivery({ destination_address: 'x', dropoff_lat: 1, dropoff_lng: 1 })).rejects.toThrow('Too Many Requests');
  });

  it('uses the plain message when the body is not JSON at all', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })));
    await expect(httpApi.updateVehicleStatus('v1', 'idle')).rejects.toThrow('Failed to update vehicle');
    await expect(httpApi.ingestTelemetry({ vehicle_id: 'v1', lat: 1, lng: 1 })).rejects.toThrow('Failed to ingest telemetry');
  });

  it('reads a success body the same whichever JSON type the server labels it with', async () => {
    const vehicle = { id: 'v1', plate_number: 'TLN-801' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: vehicle }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await expect(httpApi.updateVehicleStatus('v1', 'idle')).resolves.toEqual(vehicle);
  });

  it('throws on a failed list read, so a throttled refresh does not blank the console', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => problem(429, { title: 'Too Many Requests', status: 429, detail: 'Too many requests. Wait 12 seconds and try again.', error: 'Too many requests' })));
    await expect(httpApi.getVehicles()).rejects.toThrow('Too many requests');
    await expect(httpApi.getAlerts(10)).rejects.toThrow();
    await expect(httpApi.getMetrics()).rejects.toThrow();
  });

  it('reads history pages from a normal response', async () => {
    const page = { items: [], next_cursor: null };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: page }), { status: 200 })));
    await expect(httpApi.getVehiclePings('v1')).resolves.toEqual(page);
  });
});
