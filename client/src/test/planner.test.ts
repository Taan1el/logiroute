import { describe, expect, it } from 'vitest';
import { haversineDistanceKm, haversineKm, KM_PER_DEGREE } from '../../../shared/geo';
import { planRoute } from '../../../shared/route';
import {
  TWO_OPT_MAX_STOPS,
  improveTwoOpt,
  nearestNeighbourOrder,
  planOrder,
  routeLengthKm,
  scheduleRoute,
  windowNote,
  describeWindow,
  DEFAULT_PLAN_SETTINGS,
  type PlanSettings,
  type PlanStop,
} from '../../../shared/planner';

const depot = { lat: 59.4338, lng: 24.7453 };
const fixture = [
  ['A', 59.4398, 24.729], ['B', 59.4385, 24.757], ['C', 59.427, 24.724], ['D', 59.4445, 24.764], ['E', 59.428, 24.782],
  ['F', 59.4125, 24.7005], ['G', 59.4205, 24.7385], ['H', 59.4515, 24.7075], ['I', 59.4372, 24.7585], ['J', 59.4231, 24.8032],
].map(([id, lat, lng]) => ({ id: id as string, lat: lat as number, lng: lng as number }));
const ids = (list: Array<{ id: string }>) => list.map((item) => item.id).join('');

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('haversine distance', () => {
  it('matches known city distances and is symmetric', () => {
    const london = { lat: 51.5074, lng: -0.1278 };
    const paris = { lat: 48.8566, lng: 2.3522 };
    expect(haversineKm(london, paris)).toBeCloseTo(343.6, 0);
    expect(haversineKm(paris, london)).toBeCloseTo(haversineKm(london, paris), 9);
    expect(haversineKm(london, london)).toBe(0);
  });

  it('measures one degree of latitude as 111.195 km and keeps the rounded variant at 10 m', () => {
    expect(haversineKm({ lat: 10, lng: 5 }, { lat: 11, lng: 5 })).toBeCloseTo(KM_PER_DEGREE, 6);
    expect(KM_PER_DEGREE).toBeCloseTo(111.195, 3);
    expect(haversineDistanceKm({ lat: 10, lng: 5 }, { lat: 11, lng: 5 })).toBe(111.19);
  });

  it('shrinks a degree of longitude by the cosine of the latitude', () => {
    const equator = haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
    const north = haversineKm({ lat: 60, lng: 0 }, { lat: 60, lng: 1 });
    expect(north / equator).toBeCloseTo(0.5, 2);
  });
});

describe('route planning speed', () => {
  it('uses 30 km/h unless another average speed is given', () => {
    const delivery = [{ id: 'd1', tracking_code: 'T1', destination_address: 'A', dropoff_lat: 59.5, dropoff_lng: 24.7453 }];
    const slow = planRoute(depot, delivery)[0];
    const fast = planRoute(depot, delivery, 60)[0];
    expect(slow.eta_minutes).toBe(Math.round((slow.cumulative_km / 30) * 60));
    expect(fast.eta_minutes).toBe(Math.round((fast.cumulative_km / 60) * 60));
    expect(fast.eta_minutes).toBeLessThan(slow.eta_minutes);
  });
});

describe('nearest neighbour and 2-opt', () => {
  it('orders the fixture nearest first, from the depot', () => {
    const order = nearestNeighbourOrder(depot, fixture);
    expect(ids(order)).toBe('IBDACGFHEJ');
    expect(routeLengthKm(depot, order, true)).toBeCloseTo(22.8098, 3);
    expect(routeLengthKm(depot, order, false)).toBeCloseTo(19.3258, 3);
  });

  it('improves the round trip of the fixture to a pinned order and length', () => {
    const order = improveTwoOpt(depot, nearestNeighbourOrder(depot, fixture), true);
    expect(ids(order)).toBe('GFCAHDJEIB');
    expect(routeLengthKm(depot, order, true)).toBeCloseTo(19.7197, 3);
    expect(ids(planOrder(depot, fixture, true))).toBe('GFCAHDJEIB');
  });

  it('improves the open route of the fixture to a pinned order and length', () => {
    const order = planOrder(depot, fixture, false);
    expect(ids(order)).toBe('GFCAHDBIEJ');
    expect(routeLengthKm(depot, order, false)).toBeCloseTo(16.4003, 3);
  });

  it('is never longer than the order it was given and keeps every stop once', () => {
    const random = seeded(7);
    for (let run = 0; run < 60; run += 1) {
      const count = 2 + Math.floor(random() * 25);
      const stops = Array.from({ length: count }, (_, index) => ({ id: `s${index}`, lat: 59.3 + random() * 0.2, lng: 24.5 + random() * 0.4 }));
      for (const closed of [true, false]) {
        const start = run % 2 === 0 ? stops : nearestNeighbourOrder(depot, stops);
        const result = improveTwoOpt(depot, start, closed);
        expect(routeLengthKm(depot, result, closed)).toBeLessThanOrEqual(routeLengthKm(depot, start, closed) + 1e-9);
        expect(result.map((stop) => stop.id).sort()).toEqual(stops.map((stop) => stop.id).sort());
      }
    }
  });

  it('handles empty, single and two-stop routes and leaves the input alone', () => {
    expect(planOrder(depot, [], true)).toEqual([]);
    expect(planOrder(depot, [fixture[0]], true)).toEqual([fixture[0]]);
    const input = [fixture[5], fixture[0]];
    const copy = [...input];
    improveTwoOpt(depot, input, false);
    expect(input).toEqual(copy);
    expect(ids(improveTwoOpt({ lat: 0, lng: 0 }, [{ id: 'far', lat: 0, lng: 2 }, { id: 'near', lat: 0, lng: 1 }], false))).toBe('nearfar');
  });

  it('skips the improvement pass on very long routes but still orders them', () => {
    const random = seeded(3);
    const stops = Array.from({ length: TWO_OPT_MAX_STOPS + 1 }, (_, index) => ({ id: `s${index}`, lat: 59.3 + random() * 0.2, lng: 24.5 + random() * 0.4 }));
    expect(improveTwoOpt(depot, stops, true)).toEqual(stops);
  });
});

const line = (...entries: Array<[string, number, Partial<PlanStop>?]>): PlanStop[] =>
  entries.map(([id, lat, extra]) => ({ id, name: id, lat, lng: 0, vehicleId: 'v1', ...extra }));
const settings: PlanSettings = { speedKmh: 60, serviceMinutes: 5, startMinutes: 480, returnToDepot: true };
const origin = { lat: 0, lng: 0 };

describe('schedule and time windows', () => {
  it('adds up distance, driving time, service time and the way back', () => {
    const schedule = scheduleRoute(origin, 'v1', line(['S1', 0.1], ['S2', 0.2], ['S3', 0.3]), settings);
    const leg = (0.1 * KM_PER_DEGREE);
    expect(schedule.stops.map((entry) => [entry.arrival, entry.departure])).toEqual([[491, 496], [507, 512], [523, 528]]);
    expect(schedule.stops[0].legKm).toBeCloseTo(leg, 6);
    expect(schedule.returnKm).toBeCloseTo(3 * leg, 6);
    expect(schedule.totalKm).toBeCloseTo(6 * leg, 6);
    expect(schedule.driveMinutes).toBeCloseTo(6 * leg, 6);
    expect(schedule.finish).toBe(562);
    expect(schedule.lateCount).toBe(0);
  });

  it('ends at the last departure when the route does not return', () => {
    const schedule = scheduleRoute(origin, 'v1', line(['S1', 0.1], ['S2', 0.2]), { ...settings, returnToDepot: false });
    expect(schedule.returnKm).toBe(0);
    expect(schedule.finish).toBe(512);
    expect(schedule.totalKm).toBeCloseTo(0.2 * KM_PER_DEGREE, 6);
  });

  it('uses a stop\'s own service time instead of the default', () => {
    const schedule = scheduleRoute(origin, 'v1', line(['S1', 0.1, { serviceMinutes: 20 }], ['S2', 0.2]), settings);
    expect(schedule.stops[0].serviceMinutes).toBe(20);
    expect(schedule.stops[0].departure).toBe(511);
    expect(schedule.stops[1].arrival).toBe(522);
  });

  it('waits for a window to open and flags arrivals after it closes, without changing the order', () => {
    const stops = line(['S1', 0.1, { windowStart: 510, windowEnd: 540 }], ['S2', 0.2], ['S3', 0.3, { windowEnd: 525 }]);
    const schedule = scheduleRoute(origin, 'v1', stops, settings);
    const [first, , third] = schedule.stops;
    expect(first).toMatchObject({ arrival: 491, waitMinutes: 19, lateMinutes: 0, departure: 515 });
    expect(third).toMatchObject({ arrival: 542, lateMinutes: 17 });
    expect(schedule.lateCount).toBe(1);
    expect(schedule.stops.map((entry) => entry.stop.id)).toEqual(['S1', 'S2', 'S3']);
    expect(windowNote(first)?.kind).toBe('wait');
    expect(windowNote(first)?.text).toBe('Arrives 08:11 and waits 19 min for the window to open at 08:30');
    expect(windowNote(third)).toEqual({ kind: 'late', text: 'Arrives 09:02, 17 min after the window closes at 08:45' });
    expect(windowNote(schedule.stops[1])).toBeNull();
  });

  it('counts an arrival exactly at the end of the window as on time and shows times past midnight', () => {
    const exact = scheduleRoute(origin, 'v1', line(['S1', 0.1, { windowEnd: 491 }]), settings);
    expect(exact.lateCount).toBe(0);
    const night = scheduleRoute(origin, 'v1', line(['S1', 0.1, { windowEnd: 1300 }]), { ...settings, startMinutes: 1430 });
    expect(night.stops[0].lateMinutes).toBe(141);
    expect(windowNote(night.stops[0])?.text).toContain('Arrives 00:01 +1d');
  });

  it('describes a window in words', () => {
    expect(describeWindow({ windowStart: 540, windowEnd: 690 })).toBe('09:00 to 11:30');
    expect(describeWindow({ windowStart: 540 })).toBe('from 09:00');
    expect(describeWindow({ windowEnd: 690 })).toBe('until 11:30');
    expect(describeWindow({})).toBe('');
    expect(DEFAULT_PLAN_SETTINGS.speedKmh).toBe(30);
  });

  it('gives an empty route no distance and a finish at the start time', () => {
    const schedule = scheduleRoute(origin, 'v1', [], settings);
    expect(schedule).toMatchObject({ totalKm: 0, driveMinutes: 0, finish: 480, lateCount: 0 });
  });
});
