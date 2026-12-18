import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import type { Delivery, Vehicle } from '../../shared/types.js';

describe('delivery transaction recovery', () => {
  let context: AppContext;
  const api = () => request(context.app);
  const deliveries = async (): Promise<Delivery[]> => (await api().get('/api/deliveries')).body.data;
  const vehicles = async (): Promise<Vehicle[]> => (await api().get('/api/vehicles')).body.data;
  const snapshot = async () => ({ deliveries: await deliveries(), vehicles: await vehicles() });
  const input = { destination_address: 'Recovery stop', dropoff_lat: 59.43, dropoff_lng: 24.76 };

  beforeEach(() => { context = createApp(':memory:', true); });
  afterEach(() => { context.db.close(); });

  function failVehicleWrite() {
    context.db.exec(`CREATE TEMP TRIGGER fail_write BEFORE UPDATE OF status ON vehicles
      BEGIN SELECT RAISE(ABORT, 'Vehicle write failed'); END;`);
  }

  it('rolls back creation when reserving the vehicle fails, then allows retry', async () => {
    const idle = (await vehicles()).find(v => v.status === 'idle')!;
    const before = await snapshot();
    failVehicleWrite();
    const failed = await api().post('/api/deliveries').send({ ...input, vehicle_id: idle.id });
    expect(failed.body.success).toBe(false);
    expect(failed.status).toBe(500);
    expect(failed.body).toMatchObject({ success: false, error: 'Internal Server Error' });
    expect(await snapshot()).toEqual(before);

    context.db.exec('DROP TRIGGER fail_write');
    const retry = await api().post('/api/deliveries').send({ ...input, vehicle_id: idle.id });
    expect(retry.status).toBe(201);
    expect(retry.body.data).toMatchObject({ vehicle_id: idle.id, status: 'dispatched' });
    expect(await deliveries()).toHaveLength(before.deliveries.length + 1);
    expect((await vehicles()).find(v => v.id === idle.id)?.status).toBe('en_route');
  });

  it.each(['vehicle', 'delivery'] as const)('rolls back assignment when the %s status write fails', async (target) => {
    const pending = (await deliveries()).find(d => d.status === 'pending')!;
    const idle = (await vehicles()).find(v => v.status === 'idle')!;
    const before = await snapshot();
    if (target === 'vehicle') {
      failVehicleWrite();
    } else {
      context.db.exec(`CREATE TEMP TRIGGER fail_write BEFORE UPDATE OF status ON deliveries
        BEGIN SELECT RAISE(ABORT, 'Delivery write failed'); END;`);
    }
    const assign = () => api().post(`/api/deliveries/${pending.id}/assign`).send({ vehicle_id: idle.id });
    const failed = await assign();
    expect(failed.body.success).toBe(false);
    expect(failed.status).toBe(500);
    expect(failed.body).toMatchObject({ success: false, error: 'Internal Server Error' });
    expect(await snapshot()).toEqual(before);

    context.db.exec('DROP TRIGGER fail_write');
    const retry = await assign();
    expect(retry.status).toBe(200);
    expect(retry.body.data).toMatchObject({ vehicle_id: idle.id, status: 'dispatched' });
    expect((await vehicles()).find(v => v.id === idle.id)?.status).toBe('en_route');
  });

  it('rolls back completion when releasing the vehicle fails, then allows retry', async () => {
    const idle = (await vehicles()).find(v => v.status === 'idle')!;
    const created = await api().post('/api/deliveries').send({ ...input, vehicle_id: idle.id });
    expect(created.status).toBe(201);
    const url = `/api/deliveries/${created.body.data.id}/status`;
    for (const status of ['in_transit', 'arrived_at_hub']) {
      expect((await api().patch(url).send({ status })).status).toBe(200);
    }
    const before = await snapshot();
    failVehicleWrite();
    const failed = await api().patch(url).send({ status: 'completed' });
    expect(failed.body.success).toBe(false);
    expect(failed.status).toBe(500);
    expect(failed.body).toMatchObject({ success: false, error: 'Internal Server Error' });
    expect(await snapshot()).toEqual(before);

    context.db.exec('DROP TRIGGER fail_write');
    const retry = await api().patch(url).send({ status: 'completed' });
    expect(retry.status).toBe(200);
    expect(retry.body.data).toMatchObject({ status: 'completed', eta_minutes: 0 });
    expect((await vehicles()).find(v => v.id === idle.id)?.status).toBe('idle');
  });

  it('allows a valid write after a rejected transition', async () => {
    const pending = (await deliveries()).find(d => d.status === 'pending')!;
    const before = await snapshot();
    const failed = await api().patch(`/api/deliveries/${pending.id}/status`).send({ status: 'completed' });
    expect(failed.status).toBe(400);
    expect(await snapshot()).toEqual(before);
    expect((await api().post('/api/deliveries').send(input)).status).toBe(201);
  });
});
