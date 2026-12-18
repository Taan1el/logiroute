import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import type { Delivery } from '../../shared/types.js';

describe('telemetry transaction recovery', () => {
  let context: AppContext;
  let delivery: Delivery;
  const api = () => request(context.app);
  const rows = (table: string) => context.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
  const snapshot = () => ({
    pings: rows('telemetry_pings'), vehicles: rows('vehicles'),
    alerts: rows('alert_events'), deliveries: rows('deliveries'),
  });
  const ingest = (lat = delivery.dropoff_lat, lng = delivery.dropoff_lng) =>
    api().post('/api/telemetry/ingest').send({
      vehicle_id: delivery.vehicle_id, lat, lng, speed_kmh: 90, battery_percent: 10,
    });

  beforeEach(async () => {
    context = createApp(':memory:', true);
    const deliveries: Delivery[] = (await api().get('/api/deliveries')).body.data;
    delivery = deliveries.find(d => d.status === 'in_transit')!;
  });
  afterEach(() => { context.db.close(); });

  it.each([
    ['ping', 'BEFORE INSERT ON telemetry_pings'],
    ['position', 'BEFORE UPDATE OF current_lat ON vehicles'],
    ['later alert', "BEFORE INSERT ON alert_events WHEN NEW.type = 'low_battery'"],
    ['arrival', 'BEFORE UPDATE OF status ON deliveries'],
    ['ETA', 'BEFORE UPDATE OF eta_minutes ON deliveries'],
  ])('rolls back a failed %s write and preserves threshold alerts on retry', async (stage, trigger) => {
    const before = snapshot();
    context.db.exec(`CREATE TEMP TRIGGER fail_write ${trigger}
      BEGIN SELECT RAISE(ABORT, 'Telemetry write failed'); END;`);
    const send = () => stage === 'ETA' ? ingest(59.42, 24.80) : ingest();
    const failed = await send();
    expect(failed.status).toBe(500);
    expect(failed.body).toMatchObject({ success: false, error: 'Internal Server Error' });
    expect(failed.body.success).toBe(false);
    expect(snapshot()).toEqual(before);

    context.db.exec('DROP TRIGGER fail_write');
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(retry.body.data.vehicle).toMatchObject({ battery_percent: 10, speed_kmh: 90 });
    const alerts = retry.body.data.triggeredAlerts;
    expect(alerts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'low_battery' }),
      expect.objectContaining({ type: 'overspeed_detected' }),
    ]));
    expect(rows('telemetry_pings')).toHaveLength(before.pings.length + 1);
    expect(rows('alert_events')).toHaveLength(before.alerts.length + alerts.length);
    const updated = (await api().get(`/api/deliveries/${delivery.id}`)).body.data;
    if (stage === 'ETA') {
      expect(updated.status).toBe('in_transit');
      expect(updated.eta_minutes).not.toBe(delivery.eta_minutes);
    } else {
      expect(updated).toMatchObject({ status: 'arrived_at_hub', eta_minutes: 0 });
    }
  });

  it('rolls back earlier delivery updates when a later delivery fails', async () => {
    context.db.prepare(`INSERT INTO deliveries
      SELECT 'second-stop', 'SECOND-STOP', vehicle_id, pickup_lat, pickup_lng,
        dropoff_lat, dropoff_lng, destination_address, status, distance_km,
        eta_minutes, '2000-01-01T00:00:00.000Z', updated_at
      FROM deliveries WHERE id = ?`).run(delivery.id);
    const before = snapshot();
    context.db.exec(`CREATE TEMP TRIGGER fail_write BEFORE UPDATE ON deliveries
      WHEN NEW.id = 'second-stop'
      BEGIN SELECT RAISE(ABORT, 'Second stop write failed'); END;`);
    expect((await ingest()).body.success).toBe(false);
    expect(snapshot()).toEqual(before);

    context.db.exec('DROP TRIGGER fail_write');
    expect((await ingest()).status).toBe(200);
    for (const id of [delivery.id, 'second-stop']) {
      expect((await api().get(`/api/deliveries/${id}`)).body.data)
        .toMatchObject({ status: 'arrived_at_hub', eta_minutes: 0 });
    }
    expect(rows('telemetry_pings')).toHaveLength(before.pings.length + 1);
  });

  it.each(['invalid', 'missing vehicle'])('allows valid ingestion after %s rejection', async (reason) => {
    const before = snapshot();
    const failed = await api().post('/api/telemetry/ingest').send({
      vehicle_id: reason === 'invalid' ? delivery.vehicle_id : 'missing',
      lat: reason === 'invalid' ? 91 : 59.43, lng: 24.74,
    });
    expect(failed.status).toBe(reason === 'invalid' ? 400 : 404);
    expect(snapshot()).toEqual(before);
    expect((await ingest()).status).toBe(200);
  });
});
