import { describe, expect, it } from 'vitest';
import { parseStopsCsv } from '../../../shared/stops';
import { routeLengthKm, DEFAULT_PLAN_SETTINGS } from '../../../shared/planner';
import {
  addVehicle, buildPlan, checkVehicleName, checkWorkspaceData, emptyWorkspace, moveStop, placeStop, planAllRoutes,
  removeVehicle, renameVehicle, routeStops, setDepot, unassignedStops, workspaceFromImport, type WorkspaceData,
} from '../../../shared/workspace';

const FILE = [
  'name,lat,lng,vehicle,window_end',
  'Depot,59.4338,24.7453,,',
  'A,59.4398,24.729,Van A,',
  'B,59.4385,24.757,Van A,',
  'C,59.427,24.724,Van B,',
  'D,59.4445,24.764,Van A,',
  'E,59.428,24.782,Van B,',
  'F,59.4125,24.7005,,',
].join('\n');

const load = (planRoutes = false) => workspaceFromImport(parseStopsCsv(FILE, 'f.csv'), DEFAULT_PLAN_SETTINGS, planRoutes);
const names = (data: WorkspaceData, vehicleId: string) => routeStops(data, vehicleId).map((stop) => stop.name).join('');

describe('workspace from an import', () => {
  it('makes the first stop the depot, creates the named vehicles and leaves unnamed rows unassigned', () => {
    const data = load();
    expect(data.depotId).toBe('s1');
    expect(data.vehicles).toEqual([{ id: 'v1', name: 'Van A' }, { id: 'v2', name: 'Van B' }]);
    expect(names(data, 'v1')).toBe('ABD');
    expect(names(data, 'v2')).toBe('CE');
    expect(unassignedStops(data).map((stop) => stop.name)).toEqual(['F']);
    expect(data.sourceName).toBe('f.csv');
    expect(checkWorkspaceData(JSON.parse(JSON.stringify(data)))).toEqual({ ok: true, data });
  });

  it('gives every stop to one vehicle when the file names none', () => {
    const data = workspaceFromImport(parseStopsCsv('name,lat,lng\nDepot,59.1,24.1\nA,59.2,24.2\nB,59.3,24.3', 'x.csv'), DEFAULT_PLAN_SETTINGS, false);
    expect(data.vehicles).toEqual([{ id: 'v1', name: 'Vehicle 1' }]);
    expect(names(data, 'v1')).toBe('AB');
    expect(buildPlan(data).stopCount).toBe(2);
  });

  it('plans each vehicle when asked and never leaves a route longer than the file order', () => {
    const asListed = load(false);
    const planned = load(true);
    const depot = asListed.stops[0];
    for (const vehicle of asListed.vehicles) {
      const before = routeLengthKm(depot, routeStops(asListed, vehicle.id), true);
      const after = routeLengthKm(depot, routeStops(planned, vehicle.id), true);
      expect(after).toBeLessThanOrEqual(before + 1e-9);
      expect(routeStops(planned, vehicle.id)).toHaveLength(routeStops(asListed, vehicle.id).length);
    }
    expect(unassignedStops(planned)).toHaveLength(1);
    expect(planAllRoutes(emptyWorkspace())).toEqual(emptyWorkspace());
  });
});

describe('manual changes', () => {
  it('moves a stop up and down within its vehicle and stops at the ends', () => {
    let data = load();
    expect(names(data, 'v1')).toBe('ABD');
    expect(moveStop(data, 's2', -1)).toBe(data);
    expect(moveStop(data, 's5', 1)).toBe(data);
    data = moveStop(data, 's5', -1);
    expect(names(data, 'v1')).toBe('ADB');
    data = moveStop(data, 's2', 1);
    expect(names(data, 'v1')).toBe('DAB');
    data = moveStop(data, 's2', 1);
    expect(names(data, 'v1')).toBe('DBA');
    data = moveStop(data, 's2', -1);
    expect(names(data, 'v1')).toBe('DAB');
    data = moveStop(data, 's6', -1);
    expect(names(data, 'v2')).toBe('EC');
    expect(moveStop(data, 's1', 1)).toBe(data);
    expect(moveStop(data, 's7', 1)).toBe(data);
    expect(data.unbacked).toBe(true);
  });

  it('moves a stop to another vehicle at the end or before a chosen stop', () => {
    let data = load();
    data = placeStop(data, 's2', 'v2', null);
    expect(names(data, 'v1')).toBe('BD');
    expect(names(data, 'v2')).toBe('CEA');
    data = placeStop(data, 's5', 'v2', 's4');
    expect(names(data, 'v2')).toBe('DCEA');
    data = placeStop(data, 's7', 'v1', null);
    expect(names(data, 'v1')).toBe('BF');
    data = placeStop(data, 's7', null, null);
    expect(unassignedStops(data).map((stop) => stop.name)).toEqual(['F']);
    expect(placeStop(data, 's7', 'missing', null)).toBe(data);
    expect(placeStop(data, 's1', 'v1', null)).toBe(data);
    expect(placeStop(data, 's3', 'v1', 's3')).toBe(data);
  });

  it('keeps a stop at the end of the target vehicle when the stop named to go before is on another vehicle', () => {
    const data = placeStop(load(), 's2', 'v2', 's3');
    expect(names(data, 'v2')).toBe('CEA');
  });

  it('changes the depot, releasing it from its vehicle', () => {
    const data = setDepot(load(), 's4');
    expect(data.depotId).toBe('s4');
    expect(names(data, 'v2')).toBe('E');
    expect(unassignedStops(data).map((stop) => stop.name)).toEqual(['Depot', 'F']);
    expect(buildPlan(data).depot?.name).toBe('C');
    expect(setDepot(data, 'nope')).toBe(data);
  });

  it('adds, renames and removes vehicles, refusing empty and duplicate names', () => {
    let data = load();
    expect(checkVehicleName(data, '  ')).toBe('Enter a name for the vehicle.');
    expect(checkVehicleName(data, 'van a')).toBe('A vehicle called van a already exists.');
    expect(checkVehicleName(data, 'x'.repeat(61))).toBe('Use at most 60 characters for a vehicle name.');
    expect(checkVehicleName(data, 'Van A', 'v1')).toBeNull();
    expect(addVehicle(data, 'Van A')).toBe(data);
    data = addVehicle(data, '  Van   C ');
    expect(data.vehicles.map((vehicle) => vehicle.name)).toEqual(['Van A', 'Van B', 'Van C']);
    data = renameVehicle(data, 'v3', 'Bike');
    expect(data.vehicles[2]).toEqual({ id: 'v3', name: 'Bike' });
    expect(renameVehicle(data, 'v3', 'Van A')).toBe(data);
    data = removeVehicle(data, 'v1');
    expect(data.vehicles.map((vehicle) => vehicle.id)).toEqual(['v2', 'v3']);
    expect(unassignedStops(data).map((stop) => stop.name)).toEqual(['A', 'B', 'D', 'F']);
    data = addVehicle(data, 'Again');
    expect(new Set(data.vehicles.map((vehicle) => vehicle.id)).size).toBe(data.vehicles.length);
  });
});

describe('plan view', () => {
  it('totals the vehicles and counts late arrivals across them', () => {
    const data = load();
    data.stops = data.stops.map((stop) => (stop.name === 'D' ? { ...stop, windowEnd: 8 * 60 } : stop));
    const plan = buildPlan(data);
    expect(plan.routes.map((route) => route.vehicle.name)).toEqual(['Van A', 'Van B']);
    expect(plan.stopCount).toBe(6);
    expect(plan.lateCount).toBe(1);
    expect(plan.routes[0].schedule.lateCount).toBe(1);
    expect(plan.totalKm).toBeCloseTo(plan.routes[0].schedule.totalKm + plan.routes[1].schedule.totalKm, 9);
    expect(plan.unassigned.map((stop) => stop.name)).toEqual(['F']);
    expect(buildPlan(emptyWorkspace())).toMatchObject({ depot: null, routes: [], stopCount: 0 });
  });
});

describe('saved data check', () => {
  const good = () => JSON.parse(JSON.stringify(load())) as Record<string, any>;
  const problem = (change: (data: Record<string, any>) => void): string => {
    const data = good();
    change(data);
    const result = checkWorkspaceData(data);
    return result.ok ? 'accepted' : result.message;
  };

  it('accepts what the planner saves, including an empty workspace', () => {
    expect(checkWorkspaceData(good()).ok).toBe(true);
    expect(checkWorkspaceData(emptyWorkspace()).ok).toBe(true);
  });

  it('names the path and the expected value of the first problem', () => {
    expect(checkWorkspaceData('x')).toEqual({ ok: false, message: 'workspace: expected an object, got "x"' });
    expect(problem((d) => { d.version = 2; })).toBe('version: expected 1, got 2');
    expect(problem((d) => { d.stops[2].lat = 'north'; })).toBe('stops[2].lat: expected a number from -90 to 90, got "north"');
    expect(problem((d) => { d.stops[2].lng = 181; })).toBe('stops[2].lng: expected a number from -180 to 180, got 181');
    expect(problem((d) => { d.stops[2].vehicleId = 'v9'; })).toBe('stops[2].vehicleId: expected null or the id of a listed vehicle, got "v9"');
    expect(problem((d) => { d.stops[3].id = 's1'; })).toBe('stops[3].id: expected a unique id, got "s1"');
    expect(problem((d) => { d.depotId = 'zzz'; })).toBe('depotId: expected null or the id of a listed stop, got "zzz"');
    expect(problem((d) => { d.stops[1].windowStart = 2000; })).toBe('stops[1].windowStart: expected whole minutes from 0 to 1439, got 2000');
    expect(problem((d) => { d.settings.speedKmh = 0; })).toBe('settings.speedKmh: expected a number from 5 to 130, got 0');
    expect(problem((d) => { d.settings.returnToDepot = 'yes'; })).toBe('settings.returnToDepot: expected true or false, got "yes"');
    expect(problem((d) => { d.vehicles = {}; })).toBe('vehicles: expected a list, got {}');
    expect(problem((d) => { delete d.settings; })).toBe('settings: expected an object, got nothing');
  });
});
