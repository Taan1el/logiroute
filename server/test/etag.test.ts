import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';

let context: AppContext;
beforeEach(() => { context = createApp(':memory:', true); });
afterEach(() => { context.db.close(); });
const api = () => request(context.app);

async function idleVehicle(): Promise<string> {
  const list = await api().get('/api/vehicles');
  return list.body.data.find((v: { status: string }) => v.status === 'idle').id;
}

async function newDelivery(): Promise<{ id: string; etag: string }> {
  const res = await api().post('/api/deliveries').send({ destination_address: 'Endla 45, Tallinn', dropoff_lat: 59.427, dropoff_lng: 24.724 });
  expect(res.status).toBe(201);
  return { id: res.body.data.id, etag: res.headers.etag };
}

describe('ETag on single records', () => {
  it('sends a strong ETag with a vehicle, the same one until it changes', async () => {
    const id = await idleVehicle();
    const first = await api().get(`/api/vehicles/${id}`);
    expect(first.headers.etag).toMatch(/^"[A-Za-z0-9_-]+"$/);
    expect((await api().get(`/api/vehicles/${id}`)).headers.etag).toBe(first.headers.etag);
    await api().post('/api/telemetry/ingest').send({ vehicle_id: id, lat: 59.41, lng: 24.71, speed_kmh: 20 });
    expect((await api().get(`/api/vehicles/${id}`)).headers.etag).not.toBe(first.headers.etag);
  });

  it('answers 304 to If-None-Match with the current ETag', async () => {
    const id = await idleVehicle();
    const first = await api().get(`/api/vehicles/${id}`);
    const again = await api().get(`/api/vehicles/${id}`).set('If-None-Match', first.headers.etag);
    expect(again.status).toBe(304);
  });

  it('sends an ETag with a created, changed or assigned delivery', async () => {
    const created = await newDelivery();
    expect(created.etag).toMatch(/^"[A-Za-z0-9_-]+"$/);
    const assigned = await api().post(`/api/deliveries/${created.id}/assign`).send({ vehicle_id: await idleVehicle() });
    expect(assigned.status).toBe(200);
    expect(assigned.headers.etag).not.toBe(created.etag);
    const read = await api().get(`/api/deliveries/${created.id}`);
    expect(read.headers.etag).toBe(assigned.headers.etag);
  });

  it('leaves the response body as it was', async () => {
    const id = await idleVehicle();
    const res = await api().get(`/api/vehicles/${id}`);
    expect(res.body).toEqual({ success: true, data: expect.objectContaining({ id, plate_number: expect.any(String) }) });
  });
});

describe('If-Match', () => {
  it('changes nothing about requests that do not send it', async () => {
    const { id } = await newDelivery();
    expect((await api().post(`/api/deliveries/${id}/assign`).send({ vehicle_id: await idleVehicle() })).status).toBe(200);
  });

  it('lets the first of two editors save and answers 412 to the second', async () => {
    const { id, etag } = await newDelivery();
    const vehicleId = await idleVehicle();
    // Both editors loaded the delivery as it was when it was created.
    const first = await api().post(`/api/deliveries/${id}/assign`).set('If-Match', etag).send({ vehicle_id: vehicleId });
    expect(first.status).toBe(200);

    const second = await api().patch(`/api/deliveries/${id}/status`).set('If-Match', etag).send({ status: 'in_transit' });
    expect(second.status).toBe(412);
    expect(second.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(second.body).toMatchObject({ status: 412, title: 'Precondition Failed', success: false });
    expect(second.body.error).toMatch(/changed after you loaded it/);

    const unchanged = await api().get(`/api/deliveries/${id}`);
    expect(unchanged.body.data.status).toBe('dispatched');

    const retry = await api().patch(`/api/deliveries/${id}/status`).set('If-Match', first.headers.etag).send({ status: 'in_transit' });
    expect(retry.status).toBe(200);
    expect(retry.body.data.status).toBe('in_transit');
  });

  it('checks vehicle status changes too', async () => {
    const id = await idleVehicle();
    const loaded = await api().get(`/api/vehicles/${id}`);
    const done = await api().patch(`/api/vehicles/${id}/status`).set('If-Match', loaded.headers.etag).send({ status: 'maintenance' });
    expect(done.status).toBe(200);
    const stale = await api().patch(`/api/vehicles/${id}/status`).set('If-Match', loaded.headers.etag).send({ status: 'idle' });
    expect(stale.status).toBe(412);
    expect((await api().get(`/api/vehicles/${id}`)).body.data.status).toBe('maintenance');
    expect((await api().patch(`/api/vehicles/${id}/status`).set('If-Match', done.headers.etag).send({ status: 'idle' })).status).toBe(200);
  });

  it('takes * for any current record and a list of tags, and never a weak tag', async () => {
    const id = await idleVehicle();
    const { headers } = await api().get(`/api/vehicles/${id}`);
    expect((await api().patch(`/api/vehicles/${id}/status`).set('If-Match', '*').send({ status: 'maintenance' })).status).toBe(200);
    const next = await api().get(`/api/vehicles/${id}`);
    expect((await api().patch(`/api/vehicles/${id}/status`).set('If-Match', `"nope", ${next.headers.etag}`).send({ status: 'idle' })).status).toBe(200);
    const weak = await api().get(`/api/vehicles/${id}`);
    expect((await api().patch(`/api/vehicles/${id}/status`).set('If-Match', `W/${weak.headers.etag}`).send({ status: 'maintenance' })).status).toBe(412);
    expect(headers.etag).toBeDefined();
  });

  it('answers 404, not 412, for a record that does not exist', async () => {
    const res = await api().patch('/api/deliveries/missing/status').set('If-Match', '"abc"').send({ status: 'dispatched' });
    expect(res.status).toBe(404);
  });
});
