import { KM_PER_DEGREE } from './geo.js';
import type { GeoPoint } from './types.js';

export interface Viewport {
  width: number;
  height: number;
  /** Space kept free on every side, in the same units as width and height. */
  padding: number;
}

export interface ScaleBar {
  km: number;
  /** Length of the bar in map units. */
  length: number;
  label: string;
}

export interface FittedMap {
  /** Map units for a point. */
  project: (point: GeoPoint) => { x: number; y: number };
  /** Map units that stand for one kilometre. */
  unitsPerKm: number;
  scaleBar: ScaleBar;
}

/** Smallest span, in degrees of latitude, that the map shows. A single stop is drawn in the middle of about this much ground. */
export const MIN_SPAN_DEGREES = 0.004;

/** The longest bar from the 1, 2, 5 series that is no longer than `maxLength`, as a distance and a label. */
export function niceScaleBar(unitsPerKm: number, maxLength: number): ScaleBar {
  const limitKm = maxLength / unitsPerKm;
  const magnitude = 10 ** Math.floor(Math.log10(limitKm));
  const km = [5, 2, 1].map((factor) => factor * magnitude).find((value) => value <= limitKm) ?? magnitude;
  const label = km >= 1 ? `${Number(km.toPrecision(3))} km` : `${Math.round(km * 1000)} m`;
  return { km, length: km * unitsPerKm, label };
}

/**
 * Equirectangular projection fitted to the points. Longitude is shrunk by the
 * cosine of the middle latitude so a kilometre is as long east-west as
 * north-south, which keeps shapes right for a delivery area of a city or a
 * region. Every point lands inside the padding, nothing is clamped, and the
 * picture is centred. It is not meant for stops that span more than a few
 * hundred kilometres or cross the 180th meridian.
 */
export function fitProjection(points: GeoPoint[], viewport: Viewport): FittedMap {
  const { width, height, padding } = viewport;
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const minLat = lats.length > 0 ? Math.min(...lats) : 0;
  const maxLat = lats.length > 0 ? Math.max(...lats) : 0;
  const minLng = lngs.length > 0 ? Math.min(...lngs) : 0;
  const maxLng = lngs.length > 0 ? Math.max(...lngs) : 0;
  const centreLat = (minLat + maxLat) / 2;
  const centreLng = (minLng + maxLng) / 2;
  const cosine = Math.max(Math.cos((centreLat * Math.PI) / 180), 0.01);

  const spanY = Math.max(maxLat - minLat, MIN_SPAN_DEGREES);
  const spanX = Math.max((maxLng - minLng) * cosine, MIN_SPAN_DEGREES);
  const scale = Math.min((width - 2 * padding) / spanX, (height - 2 * padding) / spanY);
  const unitsPerKm = scale / KM_PER_DEGREE;

  return {
    project: (point) => ({
      x: Math.round((width / 2 + (point.lng - centreLng) * cosine * scale) * 10) / 10,
      y: Math.round((height / 2 - (point.lat - centreLat) * scale) * 10) / 10,
    }),
    unitsPerKm,
    scaleBar: niceScaleBar(unitsPerKm, width * 0.22),
  };
}
