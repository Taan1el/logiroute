import {
  DEFAULT_PLAN_SETTINGS,
  SERVICE_RANGE,
  SPEED_RANGE,
  planOrder,
  scheduleRoute,
  type PlanSettings,
  type PlanStop,
  type PlanVehicle,
  type VehicleSchedule,
} from './planner.js';
import { MAX_NAME_LENGTH, MAX_SERVICE_MINUTES, MAX_TEXT_LENGTH, MAX_VEHICLE_NAME_LENGTH, type ParsedStops } from './stops.js';

export const MAX_VEHICLES = 100;

/** Everything saved in the browser for the planner. The order of `stops` is the visiting order on each vehicle. */
export interface WorkspaceData {
  version: 1;
  vehicles: PlanVehicle[];
  stops: PlanStop[];
  /** The stop every vehicle starts from. It is not delivered to and can be any stop. */
  depotId: string | null;
  settings: PlanSettings;
  /** True when the plan changed after the last export. */
  unbacked: boolean;
  /** Name of the file the stops came from, or a phrase such as "pasted text". */
  sourceName?: string;
}

export function emptyWorkspace(settings: PlanSettings = DEFAULT_PLAN_SETTINGS): WorkspaceData {
  return { version: 1, vehicles: [], stops: [], depotId: null, settings: { ...settings }, unbacked: false };
}

/** Stops of one vehicle in visiting order. The depot is never part of a route. */
export function routeStops(data: WorkspaceData, vehicleId: string): PlanStop[] {
  return data.stops.filter((stop) => stop.vehicleId === vehicleId && stop.id !== data.depotId);
}

export function unassignedStops(data: WorkspaceData): PlanStop[] {
  return data.stops.filter((stop) => stop.vehicleId === null && stop.id !== data.depotId);
}

export function depotStop(data: WorkspaceData): PlanStop | null {
  return data.stops.find((stop) => stop.id === data.depotId) ?? null;
}

/** Plans every vehicle with nearest neighbour and 2-opt. Stops already on a vehicle stay on it. */
export function planAllRoutes(data: WorkspaceData): WorkspaceData {
  const depot = depotStop(data);
  if (!depot) return data;
  const ordered = data.vehicles.flatMap((vehicle) => planOrder(depot, routeStops(data, vehicle.id), data.settings.returnToDepot));
  return { ...data, stops: [depot, ...ordered, ...unassignedStops(data)], unbacked: true };
}

/**
 * Builds a workspace from parsed stops. The first stop is the depot. When the
 * file names no vehicle at all, one vehicle takes every stop; when it names
 * some, rows without a name stay unassigned.
 */
export function workspaceFromImport(parsed: ParsedStops, settings: PlanSettings, planRoutes: boolean): WorkspaceData {
  const vehicles: PlanVehicle[] = parsed.vehicles.map((name, index) => ({ id: `v${index + 1}`, name }));
  const idOf = new Map(vehicles.map((vehicle) => [vehicle.name, vehicle.id]));
  const single = vehicles.length === 0;
  if (single) vehicles.push({ id: 'v1', name: 'Vehicle 1' });

  const stops: PlanStop[] = parsed.stops.map((row, index) => {
    const stop: PlanStop = {
      id: `s${index + 1}`,
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      vehicleId: single ? 'v1' : (row.vehicle === '' ? null : (idOf.get(row.vehicle) ?? null)),
    };
    if (row.windowStart !== undefined) stop.windowStart = row.windowStart;
    if (row.windowEnd !== undefined) stop.windowEnd = row.windowEnd;
    if (row.serviceMinutes !== undefined) stop.serviceMinutes = row.serviceMinutes;
    if (row.address !== undefined) stop.address = row.address;
    if (row.notes !== undefined) stop.notes = row.notes;
    return stop;
  });
  if (stops.length > 0) stops[0].vehicleId = null;

  const data: WorkspaceData = {
    version: 1,
    vehicles,
    stops,
    depotId: stops[0]?.id ?? null,
    settings: { ...settings },
    unbacked: true,
    sourceName: parsed.source,
  };
  return planRoutes ? planAllRoutes(data) : data;
}

/**
 * Puts a stop on a vehicle (or on none) right before another stop of that
 * vehicle, or at the end of its route when `beforeStopId` is null.
 */
export function placeStop(data: WorkspaceData, stopId: string, vehicleId: string | null, beforeStopId: string | null): WorkspaceData {
  const stop = data.stops.find((candidate) => candidate.id === stopId);
  if (!stop || stop.id === data.depotId || beforeStopId === stopId) return data;
  if (vehicleId !== null && !data.vehicles.some((vehicle) => vehicle.id === vehicleId)) return data;

  const rest = data.stops.filter((candidate) => candidate.id !== stopId);
  const target = beforeStopId === null ? undefined : rest.findIndex((candidate) => candidate.id === beforeStopId && candidate.vehicleId === vehicleId);
  let index = rest.length;
  if (target !== undefined && target >= 0) index = target;
  else {
    const last = rest.reduce((found, candidate, position) => (candidate.vehicleId === vehicleId && candidate.id !== data.depotId ? position : found), -1);
    if (last >= 0) index = last + 1;
  }
  const stops = [...rest.slice(0, index), { ...stop, vehicleId }, ...rest.slice(index)];
  return { ...data, stops, unbacked: true };
}

/** One step earlier (-1) or later (1) on the same vehicle. A stop at the end of its route stays where it is. */
export function moveStop(data: WorkspaceData, stopId: string, direction: -1 | 1): WorkspaceData {
  const stop = data.stops.find((candidate) => candidate.id === stopId);
  if (!stop || stop.vehicleId === null || stop.id === data.depotId) return data;
  const route = routeStops(data, stop.vehicleId);
  const position = route.findIndex((candidate) => candidate.id === stopId);
  if (direction === -1) return position > 0 ? placeStop(data, stopId, stop.vehicleId, route[position - 1].id) : data;
  return position < route.length - 1 ? placeStop(data, stopId, stop.vehicleId, route[position + 2]?.id ?? null) : data;
}

export function setDepot(data: WorkspaceData, stopId: string): WorkspaceData {
  if (stopId === data.depotId || !data.stops.some((stop) => stop.id === stopId)) return data;
  const stops = data.stops.map((stop) => (stop.id === stopId ? { ...stop, vehicleId: null } : stop));
  return { ...data, stops, depotId: stopId, unbacked: true };
}

/** Returns an error message when the name cannot be used for a vehicle, otherwise null. */
export function checkVehicleName(data: WorkspaceData, name: string, ownId?: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed === '') return 'Enter a name for the vehicle.';
  if (trimmed.length > MAX_VEHICLE_NAME_LENGTH) return `Use at most ${MAX_VEHICLE_NAME_LENGTH} characters for a vehicle name.`;
  if (data.vehicles.some((vehicle) => vehicle.id !== ownId && vehicle.name.toLowerCase() === trimmed.toLowerCase())) return `A vehicle called ${trimmed} already exists.`;
  return null;
}

export function addVehicle(data: WorkspaceData, name: string): WorkspaceData {
  if (checkVehicleName(data, name) !== null || data.vehicles.length >= MAX_VEHICLES) return data;
  let number = data.vehicles.length + 1;
  while (data.vehicles.some((vehicle) => vehicle.id === `v${number}`)) number += 1;
  return { ...data, vehicles: [...data.vehicles, { id: `v${number}`, name: name.trim().replace(/\s+/g, ' ') }], unbacked: true };
}

export function renameVehicle(data: WorkspaceData, vehicleId: string, name: string): WorkspaceData {
  if (checkVehicleName(data, name, vehicleId) !== null) return data;
  const clean = name.trim().replace(/\s+/g, ' ');
  return { ...data, vehicles: data.vehicles.map((vehicle) => (vehicle.id === vehicleId ? { ...vehicle, name: clean } : vehicle)), unbacked: true };
}

/** Removes the vehicle; its stops stay in the workspace without a vehicle. */
export function removeVehicle(data: WorkspaceData, vehicleId: string): WorkspaceData {
  return {
    ...data,
    vehicles: data.vehicles.filter((vehicle) => vehicle.id !== vehicleId),
    stops: data.stops.map((stop) => (stop.vehicleId === vehicleId ? { ...stop, vehicleId: null } : stop)),
    unbacked: true,
  };
}

export interface RoutePlan {
  vehicle: PlanVehicle;
  schedule: VehicleSchedule;
}

export interface PlanView {
  depot: PlanStop | null;
  routes: RoutePlan[];
  unassigned: PlanStop[];
  totalKm: number;
  lateCount: number;
  stopCount: number;
}

/** Clock times, distances and window checks for every vehicle in the workspace. */
export function buildPlan(data: WorkspaceData): PlanView {
  const depot = depotStop(data);
  const routes: RoutePlan[] = depot
    ? data.vehicles.map((vehicle) => ({ vehicle, schedule: scheduleRoute(depot, vehicle.id, routeStops(data, vehicle.id), data.settings) }))
    : [];
  return {
    depot,
    routes,
    unassigned: unassignedStops(data),
    totalKm: routes.reduce((sum, route) => sum + route.schedule.totalKm, 0),
    lateCount: routes.reduce((sum, route) => sum + route.schedule.lateCount, 0),
    stopCount: data.stops.filter((stop) => stop.id !== data.depotId).length,
  };
}

type Check = { ok: true; data: WorkspaceData } | { ok: false; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const describe = (value: unknown): string => {
  const text = typeof value === 'string' ? `"${value.slice(0, 30)}"` : JSON.stringify(value);
  return text === undefined ? 'nothing' : text;
};

/** Checks data read back from storage. The message names the path of the first problem and what was expected. */
export function checkWorkspaceData(value: unknown): Check {
  const bad = (path: string, expected: string, got: unknown): Check => ({ ok: false, message: `${path}: expected ${expected}, got ${describe(got)}` });
  if (!isRecord(value)) return bad('workspace', 'an object', value);
  if (value.version !== 1) return bad('version', '1', value.version);
  if (!Array.isArray(value.vehicles)) return bad('vehicles', 'a list', value.vehicles);
  if (!Array.isArray(value.stops)) return bad('stops', 'a list', value.stops);

  const vehicleIds = new Set<string>();
  for (const [index, vehicle] of value.vehicles.entries()) {
    const path = `vehicles[${index}]`;
    if (!isRecord(vehicle)) return bad(path, 'an object', vehicle);
    if (typeof vehicle.id !== 'string' || vehicle.id === '') return bad(`${path}.id`, 'a non-empty text', vehicle.id);
    if (vehicleIds.has(vehicle.id)) return bad(`${path}.id`, 'a unique id', vehicle.id);
    if (typeof vehicle.name !== 'string' || vehicle.name === '' || vehicle.name.length > MAX_VEHICLE_NAME_LENGTH) return bad(`${path}.name`, `a text of 1 to ${MAX_VEHICLE_NAME_LENGTH} characters`, vehicle.name);
    vehicleIds.add(vehicle.id);
  }

  const stopIds = new Set<string>();
  for (const [index, stop] of value.stops.entries()) {
    const path = `stops[${index}]`;
    if (!isRecord(stop)) return bad(path, 'an object', stop);
    if (typeof stop.id !== 'string' || stop.id === '') return bad(`${path}.id`, 'a non-empty text', stop.id);
    if (stopIds.has(stop.id)) return bad(`${path}.id`, 'a unique id', stop.id);
    if (typeof stop.name !== 'string' || stop.name === '' || stop.name.length > MAX_NAME_LENGTH) return bad(`${path}.name`, `a text of 1 to ${MAX_NAME_LENGTH} characters`, stop.name);
    if (typeof stop.lat !== 'number' || !Number.isFinite(stop.lat) || Math.abs(stop.lat) > 90) return bad(`${path}.lat`, 'a number from -90 to 90', stop.lat);
    if (typeof stop.lng !== 'number' || !Number.isFinite(stop.lng) || Math.abs(stop.lng) > 180) return bad(`${path}.lng`, 'a number from -180 to 180', stop.lng);
    if (stop.vehicleId !== null && (typeof stop.vehicleId !== 'string' || !vehicleIds.has(stop.vehicleId))) return bad(`${path}.vehicleId`, 'null or the id of a listed vehicle', stop.vehicleId);
    for (const key of ['windowStart', 'windowEnd'] as const) {
      const time = stop[key];
      if (time !== undefined && (typeof time !== 'number' || !Number.isInteger(time) || time < 0 || time > 1439)) return bad(`${path}.${key}`, 'whole minutes from 0 to 1439', time);
    }
    const service = stop.serviceMinutes;
    if (service !== undefined && (typeof service !== 'number' || !Number.isFinite(service) || service < 0 || service > MAX_SERVICE_MINUTES)) return bad(`${path}.serviceMinutes`, `minutes from 0 to ${MAX_SERVICE_MINUTES}`, service);
    for (const key of ['address', 'notes'] as const) {
      const text = stop[key];
      if (text !== undefined && (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH)) return bad(`${path}.${key}`, `a text of at most ${MAX_TEXT_LENGTH} characters`, text);
    }
    stopIds.add(stop.id);
  }

  if (value.depotId === null) {
    if (value.stops.length > 0) return bad('depotId', 'the id of a listed stop', value.depotId);
  } else if (typeof value.depotId !== 'string' || !stopIds.has(value.depotId)) return bad('depotId', 'null or the id of a listed stop', value.depotId);

  const settings = value.settings;
  if (!isRecord(settings)) return bad('settings', 'an object', settings);
  if (typeof settings.speedKmh !== 'number' || !(settings.speedKmh >= SPEED_RANGE.min && settings.speedKmh <= SPEED_RANGE.max)) return bad('settings.speedKmh', `a number from ${SPEED_RANGE.min} to ${SPEED_RANGE.max}`, settings.speedKmh);
  if (typeof settings.serviceMinutes !== 'number' || !(settings.serviceMinutes >= SERVICE_RANGE.min && settings.serviceMinutes <= SERVICE_RANGE.max)) return bad('settings.serviceMinutes', `a number from ${SERVICE_RANGE.min} to ${SERVICE_RANGE.max}`, settings.serviceMinutes);
  if (typeof settings.startMinutes !== 'number' || !Number.isInteger(settings.startMinutes) || settings.startMinutes < 0 || settings.startMinutes > 1439) return bad('settings.startMinutes', 'whole minutes from 0 to 1439', settings.startMinutes);
  if (typeof settings.returnToDepot !== 'boolean') return bad('settings.returnToDepot', 'true or false', settings.returnToDepot);
  if (typeof value.unbacked !== 'boolean') return bad('unbacked', 'true or false', value.unbacked);
  if (value.sourceName !== undefined && typeof value.sourceName !== 'string') return bad('sourceName', 'a text', value.sourceName);
  return { ok: true, data: value as unknown as WorkspaceData };
}
