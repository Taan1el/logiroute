import { describeWindow, windowNote } from './planner.js';
import { formatClock, protectCell } from './stops.js';
import type { GeoPoint } from './types.js';
import type { PlanView, RoutePlan } from './workspace.js';

/** A Google Maps link carries an origin, a destination and at most this many stops between them. */
export const MAX_WAYPOINTS = 10;

const CSV_COLUMNS = ['vehicle', 'sequence', 'name', 'lat', 'lng', 'address', 'window_start', 'window_end', 'service_minutes', 'notes', 'arrival', 'departure', 'leg_km', 'window_note'] as const;

const coordinate = (value: number): string => String(Number(value.toFixed(6)));

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * The plan as CSV: the depot first, then each vehicle's stops in visiting
 * order, then stops without a vehicle. The same file can be imported again and
 * gives the same vehicles and order. A byte order mark lets spreadsheets read
 * accented letters, and text that a spreadsheet could take for a formula gets
 * a leading apostrophe.
 */
export function planToCsv(plan: PlanView): string {
  const rows: string[][] = [];
  const text = (value: string | undefined): string => (value === undefined ? '' : csvCell(protectCell(value)));
  const row = (vehicle: string, sequence: string, stop: PlanView['unassigned'][number], extra: { arrival: string; departure: string; leg: string; note: string }) => {
    rows.push([
      text(vehicle),
      sequence,
      text(stop.name),
      coordinate(stop.lat),
      coordinate(stop.lng),
      text(stop.address),
      stop.windowStart === undefined ? '' : formatClock(stop.windowStart),
      stop.windowEnd === undefined ? '' : formatClock(stop.windowEnd),
      stop.serviceMinutes === undefined ? '' : String(stop.serviceMinutes),
      text(stop.notes),
      extra.arrival,
      extra.departure,
      extra.leg,
      csvCell(extra.note),
    ]);
  };
  const blank = { arrival: '', departure: '', leg: '', note: '' };

  if (plan.depot) row('', '0', plan.depot, blank);
  for (const { vehicle, schedule } of plan.routes) {
    for (const entry of schedule.stops) {
      row(vehicle.name, String(entry.sequence), entry.stop, {
        arrival: formatClock(entry.arrival),
        departure: formatClock(entry.departure),
        leg: entry.legKm.toFixed(2),
        note: windowNote(entry)?.text ?? '',
      });
    }
  }
  for (const stop of plan.unassigned) row('', '', stop, blank);
  return `﻿${[CSV_COLUMNS.join(','), ...rows.map((fields) => fields.join(','))].join('\r\n')}\r\n`;
}

// XML 1.0 does not allow most control characters, even escaped.
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function xmlText(value: string): string {
  return value.replace(INVALID_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const gpxCoordinates = (point: GeoPoint): string => `lat="${point.lat.toFixed(6)}" lon="${(point.lng === 180 ? -180 : point.lng).toFixed(6)}"`;

/** GPX 1.1 with one route per vehicle that has stops. Each route starts at the depot and, when the plan returns, ends there. */
export function planToGpx(plan: PlanView, returnToDepot: boolean): string {
  const routes = plan.routes.filter((route) => route.schedule.stops.length > 0);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="LogiRoute" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    '    <name>LogiRoute plan</name>',
    '  </metadata>',
  ];
  for (const { vehicle, schedule } of routes) {
    lines.push('  <rte>', `    <name>${xmlText(vehicle.name)}</name>`);
    const depot = plan.depot;
    if (depot) lines.push(`    <rtept ${gpxCoordinates(depot)}>`, `      <name>${xmlText(depot.name)}</name>`, '      <desc>Depot, start</desc>', '    </rtept>');
    for (const entry of schedule.stops) {
      const details = [`Stop ${entry.sequence}`, entry.stop.address, describeWindow(entry.stop) && `window ${describeWindow(entry.stop)}`, entry.stop.notes].filter(Boolean).join('; ');
      lines.push(`    <rtept ${gpxCoordinates(entry.stop)}>`, `      <name>${xmlText(entry.stop.name)}</name>`, `      <desc>${xmlText(details)}</desc>`, '    </rtept>');
    }
    if (depot && returnToDepot) lines.push(`    <rtept ${gpxCoordinates(depot)}>`, `      <name>${xmlText(depot.name)}</name>`, '      <desc>Depot, return</desc>', '    </rtept>');
    lines.push('  </rte>');
  }
  lines.push('</gpx>');
  return `${lines.join('\n')}\n`;
}

export interface DirectionsLink {
  url: string;
  /** 1-based part number and how many parts the route needs. */
  part: number;
  parts: number;
  /** Stops this part adds, by their number on the route. */
  stopsFrom: number;
  stopsTo: number;
}

const pair = (point: GeoPoint): string => encodeURIComponent(`${point.lat.toFixed(6)},${point.lng.toFixed(6)}`);

/**
 * Google Maps directions links for a list of points in driving order. A link
 * holds an origin, a destination and at most `MAX_WAYPOINTS` points between
 * them, so a longer route becomes several links where each one starts at the
 * point the one before ended. The links are plain text: nothing is requested
 * until a person opens one.
 */
export function directionsLinks(points: GeoPoint[], stopCount: number): DirectionsLink[] {
  const spans: Array<[number, number]> = [];
  for (let from = 0; from < points.length - 1;) {
    const to = Math.min(from + MAX_WAYPOINTS + 1, points.length - 1);
    spans.push([from, to]);
    from = to;
  }
  return spans.map(([from, to], index) => {
    const waypoints = points.slice(from + 1, to).map(pair);
    const query = [`api=1`, `origin=${pair(points[from])}`, `destination=${pair(points[to])}`, ...(waypoints.length > 0 ? [`waypoints=${waypoints.join('%7C')}`] : []), 'travelmode=driving'];
    return {
      url: `https://www.google.com/maps/dir/?${query.join('&')}`,
      part: index + 1,
      parts: spans.length,
      stopsFrom: from + 1,
      stopsTo: Math.min(to, stopCount),
    };
  });
}

/** Links for one vehicle: depot, its stops in order and, when the plan returns, the depot again. */
export function vehicleDirections(plan: PlanView, route: RoutePlan, returnToDepot: boolean): DirectionsLink[] {
  const { depot } = plan;
  const stops = route.schedule.stops.map((entry) => entry.stop);
  if (!depot || stops.length === 0) return [];
  return directionsLinks([depot, ...stops, ...(returnToDepot ? [depot] : [])], stops.length);
}
