import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_SETTINGS } from '../../../shared/planner';
import { MAX_WAYPOINTS, directionsLinks, planToCsv, planToGpx, vehicleDirections } from '../../../shared/planExport';
import { parseStopsCsv } from '../../../shared/stops';
import { buildPlan, routeStops, workspaceFromImport, type WorkspaceData } from '../../../shared/workspace';

const FILE = [
  'name,lat,lng,vehicle,window_start,window_end,service_minutes,address,notes',
  'Depot,59.4338,24.7453,,,,,Vabaduse 1,',
  'A,59.4398,24.729,Van A,09:00,10:00,7,"Telliskivi 60a, Tallinn","Ring ""twice"""',
  'B & <Sons>,59.4385,24.757,Van A,,,,,Back door',
  'C,59.427,24.724,Van B,,08:10,,,',
  'D,59.4445,24.764,Van A,,,,,',
  'Loose,59.4125,24.7005,,,,,,',
].join('\n');

const load = (returnToDepot = true): WorkspaceData => {
  const data = workspaceFromImport(parseStopsCsv(FILE, 'f.csv'), DEFAULT_PLAN_SETTINGS, true);
  return { ...data, settings: { ...data.settings, returnToDepot } };
};

describe('plan CSV', () => {
  it('lists the depot, each vehicle in stop order, then unassigned stops, with a byte order mark and CRLF', () => {
    const data = load();
    const text = planToCsv(buildPlan(data));
    expect(text.startsWith('\uFEFFvehicle,sequence,name,lat,lng,address,window_start,window_end,service_minutes,notes,arrival,departure,leg_km,window_note\r\n')).toBe(true);
    expect(text.endsWith('\r\n')).toBe(true);
    const rows = parseStopsCsv(text, 'plan.csv').stops;
    expect(rows.map((row) => [row.vehicle, row.name])).toEqual([
      ['', 'Depot'],
      ...routeStops(data, 'v1').map((stop) => ['Van A', stop.name]),
      ['Van B', 'C'],
      ['', 'Loose'],
    ]);
    expect(rows[0].line).toBe(2);
  });

  it('can be imported again with the same vehicles, order, windows and text', () => {
    const data = load();
    const again = workspaceFromImport(parseStopsCsv(planToCsv(buildPlan(data)), 'plan.csv'), data.settings, false);
    const shape = (workspace: WorkspaceData) => workspace.stops.map(({ id: _id, ...rest }) => rest);
    expect(again.vehicles.map((vehicle) => vehicle.name)).toEqual(data.vehicles.map((vehicle) => vehicle.name));
    const byName = (workspace: WorkspaceData, vehicle: string) => routeStops(workspace, workspace.vehicles.find((candidate) => candidate.name === vehicle)!.id).map((stop) => stop.name);
    expect(byName(again, 'Van A')).toEqual(byName(data, 'Van A'));
    expect(shape(again).find((stop) => stop.name === 'A')).toMatchObject({ windowStart: 540, windowEnd: 600, serviceMinutes: 7, address: 'Telliskivi 60a, Tallinn', notes: 'Ring "twice"' });
    expect(again.stops.find((stop) => stop.name === 'B & <Sons>')).toBeDefined();
  });

  it('puts arrival, departure, leg length and the window note on each stop', () => {
    const rows = planToCsv(buildPlan(load())).split('\r\n');
    const c = rows.find((row) => row.startsWith('Van B,1,C'))!;
    expect(c).toMatch(/^Van B,1,C,59\.427,24\.724,,,08:10,,,\d\d:\d\d,\d\d:\d\d,\d+\.\d\d,/);
    const note = c.split(',').slice(13).join(',');
    expect(note === '' || note.startsWith('Arrives')).toBe(true);
  });

  it('protects text that a spreadsheet would take for a formula, and quotes commas, quotes and line breaks', () => {
    const data = load();
    data.stops = data.stops.map((stop) => (stop.name === 'D' ? { ...stop, name: '=HYPERLINK("x")', notes: 'line one\nline two, more' } : stop));
    const text = planToCsv(buildPlan(data));
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).toContain('"line one\nline two, more"');
    const back = parseStopsCsv(text, 'plan.csv').stops.find((stop) => stop.name === '=HYPERLINK("x")');
    expect(back?.notes).toBe('line one\nline two, more');
  });
});

describe('GPX', () => {
  const parse = (text: string) => new DOMParser().parseFromString(text, 'application/xml');

  it('is well-formed XML with one route per vehicle that has stops and a point for every stop', () => {
    const data = load();
    const text = planToGpx(buildPlan(data), data.settings.returnToDepot);
    const doc = parse(text);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.nodeName).toBe('gpx');
    expect(doc.documentElement.getAttribute('version')).toBe('1.1');
    expect(doc.documentElement.getAttribute('creator')).toBe('LogiRoute');
    const routes = [...doc.getElementsByTagName('rte')];
    expect(routes.map((route) => route.getElementsByTagName('name')[0].textContent)).toEqual(['Van A', 'Van B']);
    const points = routes.map((route) => [...route.getElementsByTagName('rtept')]);
    expect(points.map((list) => list.length)).toEqual([3 + 2, 1 + 2]);
    expect(doc.getElementsByTagName('rtept')).toHaveLength(8);
    for (const point of doc.getElementsByTagName('rtept')) {
      expect(Math.abs(Number(point.getAttribute('lat')))).toBeLessThanOrEqual(90);
      expect(Math.abs(Number(point.getAttribute('lon')))).toBeLessThan(180);
    }
    expect(points[0][0].getAttribute('lat')).toBe('59.433800');
    expect(points[0][1].getElementsByTagName('name')[0].textContent).toBe(routeStops(data, 'v1')[0].name);
    expect(points[0][4].getElementsByTagName('desc')[0].textContent).toBe('Depot, return');
    // Elements follow the order the GPX schema requires inside a route point.
    expect([...points[0][1].children].map((child) => child.nodeName)).toEqual(['name', 'desc']);
  });

  it('leaves out the way back to the depot when the plan does not return, and skips vehicles without stops', () => {
    const data = load(false);
    data.vehicles = [...data.vehicles, { id: 'v9', name: 'Spare' }];
    const doc = parse(planToGpx(buildPlan(data), false));
    expect(doc.getElementsByTagName('rte')).toHaveLength(2);
    expect(doc.getElementsByTagName('rtept')).toHaveLength(3 + 1 + 1 + 1);
  });

  it('escapes markup and drops characters XML cannot hold, so the text survives', () => {
    const data = load();
    data.stops = data.stops.map((stop) => (stop.name === 'A' ? { ...stop, name: 'Q & A <b> "x"\u0001\u0008', address: "O'Neil\uD800", notes: 'a\tb' } : stop));
    const text = planToGpx(buildPlan(data), true);
    expect(text).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    const doc = parse(text);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const names = [...doc.getElementsByTagName('rtept')].map((point) => point.getElementsByTagName('name')[0].textContent);
    expect(names).toContain('Q & A <b> "x"');
    expect([...doc.getElementsByTagName('desc')].some((desc) => desc.textContent?.includes("O'Neil"))).toBe(true);
  });

  it('writes longitude 180 as -180 because GPX excludes 180', () => {
    const data = load();
    data.stops = data.stops.map((stop) => (stop.name === 'C' ? { ...stop, lat: -16.8, lng: 180 } : stop));
    expect(planToGpx(buildPlan(data), true)).toContain('lat="-16.800000" lon="-180.000000"');
  });
});

describe('Google Maps links', () => {
  const points = (count: number) => Array.from({ length: count }, (_, index) => ({ lat: 59 + index * 0.001, lng: 24 + index * 0.002 }));
  const waypointCount = (url: string) => {
    const value = new URL(url).searchParams.get('waypoints');
    return value === null ? 0 : value.split('|').length;
  };

  it('uses one link, with every stop as a waypoint, up to the limit', () => {
    const route = points(2 + MAX_WAYPOINTS);
    const links = directionsLinks(route, route.length - 2);
    expect(links).toHaveLength(1);
    expect(waypointCount(links[0].url)).toBe(MAX_WAYPOINTS);
    const url = new URL(links[0].url);
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/dir/');
    expect(url.searchParams.get('api')).toBe('1');
    expect(url.searchParams.get('origin')).toBe('59.000000,24.000000');
    expect(url.searchParams.get('destination')).toBe('59.011000,24.022000');
    expect(url.searchParams.get('travelmode')).toBe('driving');
    expect(links[0]).toMatchObject({ part: 1, parts: 1, stopsFrom: 1, stopsTo: 10 });
  });

  it('splits longer routes so no link has more than ten waypoints and each starts where the last ended', () => {
    for (const total of [13, 23, 24, 25, 60, 101]) {
      const route = points(total);
      const links = directionsLinks(route, total - 2);
      expect(links.length).toBe(Math.ceil((total - 1) / (MAX_WAYPOINTS + 1)));
      links.forEach((link, index) => {
        expect(waypointCount(link.url)).toBeLessThanOrEqual(MAX_WAYPOINTS);
        expect(link.part).toBe(index + 1);
        expect(link.parts).toBe(links.length);
        if (index > 0) expect(new URL(link.url).searchParams.get('origin')).toBe(new URL(links[index - 1].url).searchParams.get('destination'));
      });
      expect(links[0].stopsFrom).toBe(1);
      expect(links.at(-1)?.stopsTo).toBe(total - 2);
      const visited = links.flatMap((link, index) => {
        const url = new URL(link.url);
        const inside = url.searchParams.get('waypoints')?.split('|') ?? [];
        return [...inside, url.searchParams.get('destination') ?? '', ...(index === links.length - 1 ? [] : [])];
      });
      // Every point after the first appears once as a waypoint or a destination.
      expect(visited).toHaveLength(total - 1);
    }
  });

  it('has no link for a route without a leg and leaves out the waypoints parameter for a direct one', () => {
    expect(directionsLinks([], 0)).toEqual([]);
    expect(directionsLinks(points(1), 0)).toEqual([]);
    const direct = directionsLinks(points(2), 1);
    expect(direct[0].url).not.toContain('waypoints');
  });

  it('builds a vehicle link from the depot through its stops and back', () => {
    const data = load();
    const plan = buildPlan(data);
    const van = plan.routes[0];
    const links = vehicleDirections(plan, van, true);
    expect(links).toHaveLength(1);
    const url = new URL(links[0].url);
    expect(url.searchParams.get('origin')).toBe(url.searchParams.get('destination'));
    expect(waypointCount(links[0].url)).toBe(3);
    const open = new URL(vehicleDirections(plan, van, false)[0].url);
    expect(open.searchParams.get('origin')).not.toBe(open.searchParams.get('destination'));
    expect(vehicleDirections(plan, { ...van, schedule: { ...van.schedule, stops: [] } }, true)).toEqual([]);
  });
});
