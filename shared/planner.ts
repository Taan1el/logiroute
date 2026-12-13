import { haversineKm } from './geo.js';
import type { GeoPoint } from './types.js';
import { formatClock } from './stops.js';

export interface PlanStop extends GeoPoint {
  id: string;
  name: string;
  /** Vehicle the stop is on, or null while it has none. */
  vehicleId: string | null;
  /** Minutes after midnight. */
  windowStart?: number;
  windowEnd?: number;
  /** Time spent at this stop; the plan's default applies when absent. */
  serviceMinutes?: number;
  address?: string;
  notes?: string;
}

export interface PlanVehicle {
  id: string;
  name: string;
}

export interface PlanSettings {
  speedKmh: number;
  /** Time at each stop that has no value of its own. */
  serviceMinutes: number;
  /** Time every vehicle leaves the depot, minutes after midnight. */
  startMinutes: number;
  returnToDepot: boolean;
}

export const DEFAULT_PLAN_SETTINGS: PlanSettings = { speedKmh: 30, serviceMinutes: 5, startMinutes: 8 * 60, returnToDepot: true };
export const SPEED_RANGE = { min: 5, max: 130 } as const;
export const SERVICE_RANGE = { min: 0, max: 240 } as const;
/** Above this many stops on one vehicle the improvement pass is skipped to keep the page responsive. */
export const TWO_OPT_MAX_STOPS = 800;

/** Length in km of depot, the stops in order and, when asked, the way back to the depot. */
export function routeLengthKm(depot: GeoPoint, order: GeoPoint[], returnToDepot: boolean): number {
  let total = 0;
  let from = depot;
  for (const stop of order) {
    total += haversineKm(from, stop);
    from = stop;
  }
  return returnToDepot && order.length > 0 ? total + haversineKm(from, depot) : total;
}

/** Visits the closest unvisited stop each time, starting at the depot. Ties go to the stop listed first. */
export function nearestNeighbourOrder<T extends GeoPoint>(depot: GeoPoint, stops: T[]): T[] {
  const remaining = [...stops];
  const ordered: T[] = [];
  let position = depot;
  while (remaining.length > 0) {
    let best = 0;
    let bestKm = Infinity;
    for (const [index, candidate] of remaining.entries()) {
      const km = haversineKm(position, candidate);
      if (km < bestKm) {
        best = index;
        bestKm = km;
      }
    }
    const [next] = remaining.splice(best, 1);
    ordered.push(next);
    position = next;
  }
  return ordered;
}

/**
 * 2-opt: reverse a stretch of the route whenever that makes it shorter, until
 * no reversal helps. Each accepted change shortens the route, so the result is
 * never longer than the order it was given. With `returnToDepot` the route is a
 * round trip; without it the last stop is the end and nothing is added after it.
 */
export function improveTwoOpt<T extends GeoPoint>(depot: GeoPoint, order: T[], returnToDepot: boolean): T[] {
  const count = order.length;
  if (count < 2 || count > TWO_OPT_MAX_STOPS) return [...order];

  // Node 0 is the depot, nodes 1..count are the stops in the order given.
  const nodes: GeoPoint[] = [depot, ...order];
  const distance: Float64Array[] = nodes.map(() => new Float64Array(count + 1));
  for (let from = 0; from <= count; from += 1) {
    for (let to = from + 1; to <= count; to += 1) {
      const km = haversineKm(nodes[from], nodes[to]);
      distance[from][to] = km;
      distance[to][from] = km;
    }
  }

  const sequence = Array.from({ length: count }, (_, index) => index + 1);
  const EPSILON = 1e-9;
  let improved = true;
  let passes = 0;
  while (improved && passes < 1000) {
    improved = false;
    passes += 1;
    for (let first = 0; first < count - 1; first += 1) {
      for (let last = first + 1; last < count; last += 1) {
        const before = first === 0 ? 0 : sequence[first - 1];
        const after = last === count - 1 ? (returnToDepot ? 0 : -1) : sequence[last + 1];
        const head = sequence[first];
        const tail = sequence[last];
        let change = distance[before][tail] - distance[before][head];
        if (after >= 0) change += distance[head][after] - distance[tail][after];
        if (change < -EPSILON) {
          for (let low = first, high = last; low < high; low += 1, high -= 1) {
            [sequence[low], sequence[high]] = [sequence[high], sequence[low]];
          }
          improved = true;
        }
      }
    }
  }
  return sequence.map((node) => order[node - 1]);
}

/** Nearest neighbour first, then 2-opt. */
export function planOrder<T extends GeoPoint>(depot: GeoPoint, stops: T[], returnToDepot: boolean): T[] {
  return improveTwoOpt(depot, nearestNeighbourOrder(depot, stops), returnToDepot);
}

export interface ScheduledStop {
  stop: PlanStop;
  /** 1-based position on the vehicle's route. */
  sequence: number;
  legKm: number;
  driveMinutes: number;
  /** Minutes after midnight; whole minutes. */
  arrival: number;
  /** Minutes spent waiting for a window to open. */
  waitMinutes: number;
  serviceMinutes: number;
  departure: number;
  /** Minutes past the end of the window, 0 when on time or when the stop has no window. */
  lateMinutes: number;
}

export interface VehicleSchedule {
  vehicleId: string;
  stops: ScheduledStop[];
  /** Distance of the way back to the depot, 0 when the route does not return. */
  returnKm: number;
  returnMinutes: number;
  totalKm: number;
  /** Time on the road, not counting service or waiting. */
  driveMinutes: number;
  /** Minutes after midnight when the vehicle is done: back at the depot, or leaving the last stop. */
  finish: number;
  lateCount: number;
}

/**
 * Clock times for one vehicle's stops in the order given. The vehicle leaves
 * the depot at `startMinutes` and drives straight lines at the average speed.
 * Arriving before a window opens means waiting; arriving after it closes is
 * counted as late. The plan is not changed to fit windows.
 */
export function scheduleRoute(depot: GeoPoint, vehicleId: string, stops: PlanStop[], settings: PlanSettings): VehicleSchedule {
  const minutesFor = (km: number): number => (km / settings.speedKmh) * 60;
  let clock = settings.startMinutes;
  let position: GeoPoint = depot;
  let totalKm = 0;
  let driveMinutes = 0;
  let lateCount = 0;
  const scheduled: ScheduledStop[] = [];

  for (const [index, stop] of stops.entries()) {
    const legKm = haversineKm(position, stop);
    const leg = minutesFor(legKm);
    clock += leg;
    const arrival = Math.round(clock);
    const waitMinutes = stop.windowStart !== undefined && arrival < stop.windowStart ? stop.windowStart - arrival : 0;
    const lateMinutes = stop.windowEnd !== undefined && arrival > stop.windowEnd ? arrival - stop.windowEnd : 0;
    const serviceMinutes = stop.serviceMinutes ?? settings.serviceMinutes;
    clock = Math.max(clock, arrival + waitMinutes) + serviceMinutes;
    if (lateMinutes > 0) lateCount += 1;
    totalKm += legKm;
    driveMinutes += leg;
    scheduled.push({ stop, sequence: index + 1, legKm, driveMinutes: leg, arrival, waitMinutes, serviceMinutes, departure: Math.round(clock), lateMinutes });
    position = stop;
  }

  let returnKm = 0;
  let returnMinutes = 0;
  if (settings.returnToDepot && stops.length > 0) {
    returnKm = haversineKm(position, depot);
    returnMinutes = minutesFor(returnKm);
    clock += returnMinutes;
    totalKm += returnKm;
    driveMinutes += returnMinutes;
  }
  return { vehicleId, stops: scheduled, returnKm, returnMinutes, totalKm, driveMinutes, finish: Math.round(clock), lateCount };
}

export interface WindowNote {
  kind: 'late' | 'wait';
  text: string;
}

/** What the plan does to a stop's time window, or null when the stop has no window or arrives inside it. */
export function windowNote(entry: ScheduledStop): WindowNote | null {
  const { stop } = entry;
  if (entry.lateMinutes > 0 && stop.windowEnd !== undefined) {
    return { kind: 'late', text: `Arrives ${formatClock(entry.arrival)}, ${entry.lateMinutes} min after the window closes at ${formatClock(stop.windowEnd)}` };
  }
  if (entry.waitMinutes > 0 && stop.windowStart !== undefined) {
    return { kind: 'wait', text: `Arrives ${formatClock(entry.arrival)} and waits ${entry.waitMinutes} min for the window to open at ${formatClock(stop.windowStart)}` };
  }
  return null;
}

/** `09:00 to 11:00`, `from 09:00`, `until 11:00` or an empty string. */
export function describeWindow(stop: Pick<PlanStop, 'windowStart' | 'windowEnd'>): string {
  const { windowStart, windowEnd } = stop;
  if (windowStart !== undefined && windowEnd !== undefined) return `${formatClock(windowStart)} to ${formatClock(windowEnd)}`;
  if (windowStart !== undefined) return `from ${formatClock(windowStart)}`;
  if (windowEnd !== undefined) return `until ${formatClock(windowEnd)}`;
  return '';
}
