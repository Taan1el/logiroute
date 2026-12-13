import { describe, expect, it } from 'vitest';
import { haversineKm } from '../../../shared/geo';
import { MIN_SPAN_DEGREES, fitProjection, niceScaleBar } from '../../../shared/projection';

const viewport = { width: 1000, height: 770, padding: 60 };

function expectInside(points: Array<{ lat: number; lng: number }>) {
  const map = fitProjection(points, viewport);
  for (const point of points) {
    const { x, y } = map.project(point);
    expect(x).toBeGreaterThanOrEqual(viewport.padding - 0.1);
    expect(x).toBeLessThanOrEqual(viewport.width - viewport.padding + 0.1);
    expect(y).toBeGreaterThanOrEqual(viewport.padding - 0.1);
    expect(y).toBeLessThanOrEqual(viewport.height - viewport.padding + 0.1);
  }
  return map;
}

describe('map fitting', () => {
  it('keeps every stop inside the padding wherever the stops are, with nothing clamped', () => {
    const places: Record<string, Array<{ lat: number; lng: number }>> = {
      tallinn: [{ lat: 59.4338, lng: 24.7453 }, { lat: 59.4515, lng: 24.7075 }, { lat: 59.4231, lng: 24.8032 }],
      sydney: [{ lat: -33.8688, lng: 151.2093 }, { lat: -33.95, lng: 151.1 }, { lat: -33.75, lng: 151.3 }],
      arctic: [{ lat: 78.2232, lng: 15.6267 }, { lat: 78.3, lng: 15.9 }],
      wide: [{ lat: 40, lng: -3 }, { lat: 48, lng: 11 }, { lat: 52, lng: 4 }],
      nearPole: [{ lat: 89.5, lng: 10 }, { lat: 89.9, lng: 120 }],
      west: [{ lat: 37.77, lng: -122.42 }, { lat: 37.33, lng: -121.89 }],
    };
    for (const points of Object.values(places)) expectInside(points);
    const tallinn = fitProjection(places.tallinn, viewport);
    // The old fixed Tallinn picture clamped everything beyond 59.455 N; these stay apart.
    const north = fitProjection([{ lat: 59.5, lng: 24.7 }, { lat: 59.9, lng: 24.7 }, { lat: 60.3, lng: 24.7 }], viewport);
    expect(north.project({ lat: 59.9, lng: 24.7 }).y).not.toBe(north.project({ lat: 60.3, lng: 24.7 }).y);
    expect(tallinn.project(places.tallinn[0])).not.toEqual(tallinn.project(places.tallinn[1]));
  });

  it('draws north up and east right, and fills the limiting side of the picture', () => {
    const map = fitProjection([{ lat: 59, lng: 24 }, { lat: 59.1, lng: 24.2 }], viewport);
    const southWest = map.project({ lat: 59, lng: 24 });
    const northEast = map.project({ lat: 59.1, lng: 24.2 });
    expect(northEast.x).toBeGreaterThan(southWest.x);
    expect(northEast.y).toBeLessThan(southWest.y);
    // The north-south span is the longer one on the ground, so it fills the height.
    expect(southWest.y - northEast.y).toBeCloseTo(viewport.height - 2 * viewport.padding, 0);
  });

  it('corrects longitude for latitude so distances on the picture match the ground', () => {
    const points = [{ lat: 60.1, lng: 24.5 }, { lat: 60.3, lng: 25.1 }];
    const map = fitProjection(points, viewport);
    const [a, b] = points.map((point) => map.project(point));
    const pictureKm = Math.hypot(b.x - a.x, b.y - a.y) / map.unitsPerKm;
    expect(pictureKm / haversineKm(points[0], points[1])).toBeGreaterThan(0.995);
    expect(pictureKm / haversineKm(points[0], points[1])).toBeLessThan(1.005);
    // One degree east is about half as far as one degree north at 60 N.
    const east = map.project({ lat: 60.2, lng: 25.2 }).x - map.project({ lat: 60.2, lng: 24.2 }).x;
    const north = map.project({ lat: 60.2, lng: 24.2 }).y - map.project({ lat: 61.2, lng: 24.2 }).y;
    expect(east / north).toBeCloseTo(0.5, 1);
  });

  it('centres one stop, or several stops at the same place, on about a kilometre of ground', () => {
    const one = expectInside([{ lat: 59.4, lng: 24.7 }]);
    expect(one.project({ lat: 59.4, lng: 24.7 })).toEqual({ x: 500, y: 385 });
    const twin = expectInside([{ lat: 59.4, lng: 24.7 }, { lat: 59.4, lng: 24.7 }]);
    expect(twin.unitsPerKm).toBeCloseTo(one.unitsPerKm, 9);
    expect(one.unitsPerKm * (MIN_SPAN_DEGREES * 111.195)).toBeCloseTo(viewport.height - 2 * viewport.padding, 0);
    expect(() => fitProjection([], viewport)).not.toThrow();
  });
});

describe('scale bar', () => {
  it('picks 1, 2 or 5 times a power of ten that fits in the allowed length', () => {
    expect(niceScaleBar(100, 220)).toMatchObject({ km: 2, length: 200, label: '2 km' });
    expect(niceScaleBar(100, 99)).toMatchObject({ km: 0.5, length: 50, label: '500 m' });
    expect(niceScaleBar(1, 220)).toMatchObject({ km: 200, label: '200 km' });
    expect(niceScaleBar(10000, 220)).toMatchObject({ km: 0.02, label: '20 m' });
    expect(niceScaleBar(30, 220).label).toBe('5 km');
  });

  it('is as long as the ground distance it names', () => {
    const points = [{ lat: 59.40, lng: 24.60 }, { lat: 59.48, lng: 24.90 }];
    const map = fitProjection(points, viewport);
    const { km, length } = map.scaleBar;
    expect(length).toBeLessThanOrEqual(viewport.width * 0.22 + 1e-9);
    expect(length).toBeGreaterThan(viewport.width * 0.05);
    // Two points `km` apart along a parallel are `length` apart on the picture.
    const start = { lat: 59.44, lng: 24.7 };
    const dLng = km / (111.195 * Math.cos((59.44 * Math.PI) / 180));
    const end = { lat: 59.44, lng: 24.7 + dLng };
    expect(haversineKm(start, end)).toBeCloseTo(km, 2);
    const apart = fitProjection([...points, start, end], viewport);
    expect(apart.project(end).x - apart.project(start).x).toBeCloseTo(km * apart.unitsPerKm, 0);
  });
});
