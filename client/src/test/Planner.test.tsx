import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_PLAN_SETTINGS } from '../../../shared/planner';
import { parseStopsCsv } from '../../../shared/stops';
import { routeStops, workspaceFromImport, type WorkspaceData } from '../../../shared/workspace';
import { axe } from './axe';

const downloadFile = vi.fn();
vi.mock('../local/files.js', () => ({ downloadFile: (...args: unknown[]) => downloadFile(...args) }));
vi.mock('../local/files', () => ({ downloadFile: (...args: unknown[]) => downloadFile(...args) }));

const TWO_VEHICLES = [
  'name,lat,lng,vehicle,window_end,address',
  'Depot,59.4338,24.7453,,,Vabaduse 1',
  'Alpha,59.4398,24.729,Van A,,Telliskivi 60a',
  'Bravo,59.4385,24.757,Van A,,',
  'Charlie,59.427,24.724,Van A,,',
  'Delta,59.4445,24.764,Van B,08:02,',
].join('\n');

function fileOf(name: string, text: string): File {
  const file = new File([text], name, { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
  return file;
}

beforeEach(() => {
  vi.resetModules();
  downloadFile.mockReset();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function setup(seed?: string | WorkspaceData | 'unreadable') {
  const store = await import('../local/stopWorkspace');
  if (seed === 'unreadable') {
    await store.replaceWorkspace(workspaceFromImport(parseStopsCsv(TWO_VEHICLES), DEFAULT_PLAN_SETTINGS, false));
    const raw = await import('../local/workspace');
    await raw.saveWorkspace({ version: 1, stops: 'nope' });
    vi.resetModules();
    const fresh = await import('../local/stopWorkspace');
    await fresh.initializeWorkspace();
    const { PlannerView } = await import('../components/PlannerView');
    return { store: fresh, user: userEvent.setup(), view: render(<PlannerView />) };
  }
  await store.initializeWorkspace();
  if (typeof seed === 'string') {
    await store.replaceWorkspace(workspaceFromImport(parseStopsCsv(seed, 'seed.csv'), DEFAULT_PLAN_SETTINGS, false));
  } else if (seed) await store.replaceWorkspace(seed);
  const { PlannerView } = await import('../components/PlannerView');
  return { store, user: userEvent.setup(), view: render(<PlannerView />) };
}

const route = () => screen.getByRole('region', { name: /^Route for / });
const order = () => within(route()).getAllByRole('listitem').map((li) => li.querySelector('strong')?.textContent?.replace(/^Stop \d+: /, '')).filter((text) => text && !text.startsWith('Depot') && text !== 'Back at the depot');
const names = (data: WorkspaceData | null, vehicleId: string) => routeStops(data!, vehicleId).map((stop) => stop.name).join(',');

describe('empty workspace', () => {
  it('says what to import and loads the example stops on request', async () => {
    const { user, store } = await setup();
    expect(screen.getByRole('heading', { name: 'Your workspace is empty' })).toBeInTheDocument();
    expect(screen.getByText(/name, a latitude and a longitude/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plan routes' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Use example stops' }));
    expect(await screen.findByRole('region', { name: 'Route for Van A' })).toBeInTheDocument();
    expect(await screen.findByText('Loaded 11 example stops.')).toBeInTheDocument();
    expect(store.workspaceState().data?.stops).toHaveLength(12);
    const links = within(screen.getByRole('region', { name: 'Directions links' })).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', expect.stringMatching(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=/));
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('import', () => {
  it('checks a file before saving, reports skipped rows with line numbers and creates the workspace', async () => {
    const { user, store } = await setup();
    await user.click(screen.getAllByRole('button', { name: 'Import stops' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Import stops' });
    const csv = ['name,lat,lng,vehicle', 'Depot,59.43,24.74,', 'A,59.44,24.75,Van 1', 'B,north,24.76,Van 1', 'C,59.46,24.77,Van 1', 'D,59.47,24.78,Van 2'].join('\n');
    await user.upload(within(dialog).getByLabelText('CSV file'), fileOf('round.csv', csv));
    expect(await within(dialog).findByText('round.csv has 3 valid stops for 2 vehicles and a depot, Depot.')).toBeInTheDocument();
    expect(within(dialog).getByText('1 row will be skipped:')).toBeInTheDocument();
    expect(within(dialog).getByText('round.csv, line 4, lat: expected a number such as 59.4385, got "north".')).toBeInTheDocument();
    expect(within(dialog).getByText('Importing creates your workspace from these stops.')).toBeInTheDocument();
    expect(store.workspaceState().data).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Import 3 stops' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Imported 3 stops into 2 vehicles. Skipped 1 row.')).toBeInTheDocument();
    expect(store.workspaceState().data?.vehicles.map((vehicle) => vehicle.name)).toEqual(['Van 1', 'Van 2']);
    expect(store.workspaceState().mode).toBe('workspace');
  });

  it('refuses a file that is mostly invalid and keeps the import button off', async () => {
    const { user } = await setup();
    await user.click(screen.getAllByRole('button', { name: 'Import stops' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Import stops' });
    await user.upload(within(dialog).getByLabelText('CSV file'), fileOf('bad.csv', 'town,x,y\nA,1,2'));
    expect(await within(dialog).findByText(/bad\.csv, line 1: the header row needs the columns name, lat, lng; missing name, lat, lng\. Found: town, x, y\./)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Import stops' })).toBeDisabled();
  });

  it('reads pasted text and states what it replaces before replacing a saved workspace', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    await user.click(screen.getAllByRole('button', { name: 'Import stops' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Import stops' });
    fireEvent.change(within(dialog).getByLabelText('Or paste CSV'), { target: { value: 'name,lat,lng\nHome,59.1,24.1\nShop,59.2,24.2' } });
    expect(await within(dialog).findByText('The pasted text has 1 valid stop and a depot, Home.')).toBeInTheDocument();
    expect(within(dialog).getByText('Importing replaces your 4 stops and 2 vehicles saved in this browser. Your speed, service time and start time are kept.')).toBeInTheDocument();
    expect(store.workspaceState().data?.stops).toHaveLength(5);
    await user.click(within(dialog).getByRole('button', { name: 'Replace with 1 stop' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(store.workspaceState().data?.stops.map((stop) => stop.name)).toEqual(['Home', 'Shop']);
  });

  it('keeps the dialog focus inside, closes on Escape and returns focus to the button that opened it', async () => {
    const { user } = await setup();
    const opener = screen.getAllByRole('button', { name: 'Import stops' })[0];
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Import stops' });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (let press = 0; press < 8; press += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});

describe('route editing', () => {
  it('moves a stop with the buttons, keeps focus on the stop and saves the order', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    expect(order()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    await user.click(screen.getByRole('button', { name: 'Move Charlie up' }));
    expect(order()).toEqual(['Alpha', 'Charlie', 'Bravo']);
    expect(screen.getByRole('button', { name: 'Move Charlie up' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Move Charlie up' }));
    // At the top the up button is off, so focus moves to the down button of the same stop.
    expect(screen.getByRole('button', { name: 'Move Charlie down' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Move Charlie up' })).toBeDisabled();
    expect(order()).toEqual(['Charlie', 'Alpha', 'Bravo']);
    expect(screen.getByRole('button', { name: 'Move Bravo down' })).toBeDisabled();
    await waitFor(() => expect(store.workspaceState().saveState).toBe('saved'));
    expect(names(store.workspaceState().data, 'v1')).toBe('Charlie,Alpha,Bravo');
    expect(screen.getByRole('status')).toHaveTextContent(/Moved Charlie/);
  });

  it('moves a stop to another vehicle with the picker and back to no vehicle', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    await user.selectOptions(screen.getByLabelText('Move Bravo to another vehicle'), 'Van B');
    await user.click(screen.getByRole('button', { name: 'Move Bravo to the chosen vehicle' }));
    expect(order()).toEqual(['Alpha', 'Charlie']);
    expect(names(store.workspaceState().data, 'v2')).toBe('Delta,Bravo');
    await user.selectOptions(screen.getByLabelText('Move Charlie to another vehicle'), 'No vehicle');
    await user.click(screen.getByRole('button', { name: 'Move Charlie to the chosen vehicle' }));
    const unassigned = screen.getByRole('region', { name: 'Stops without a vehicle' });
    expect(within(unassigned).getByText('Charlie')).toBeInTheDocument();
    await user.selectOptions(within(unassigned).getByLabelText('Vehicle for Charlie'), 'Van A');
    expect(screen.queryByRole('region', { name: 'Stops without a vehicle' })).not.toBeInTheDocument();
    expect(names(store.workspaceState().data, 'v1')).toBe('Alpha,Charlie');
  });

  it('reorders by dragging a stop onto another and onto a vehicle', async () => {
    const { store } = await setup(TWO_VEHICLES);
    const data = new Map<string, string>();
    const dataTransfer = { setData: (key: string, value: string) => data.set(key, value), getData: (key: string) => data.get(key) ?? '', effectAllowed: '', dropEffect: '' };
    const item = (name: string) => screen.getByText(name, { selector: 'strong' }).closest('li') as HTMLElement;
    fireEvent.dragStart(item('Charlie'), { dataTransfer });
    fireEvent.dragOver(item('Alpha'), { dataTransfer });
    fireEvent.drop(item('Alpha'), { dataTransfer });
    expect(order()).toEqual(['Charlie', 'Alpha', 'Bravo']);
    fireEvent.dragStart(item('Alpha'), { dataTransfer });
    const vehicleRow = screen.getByRole('button', { name: /^Van B/ }).closest('li') as HTMLElement;
    fireEvent.dragOver(vehicleRow, { dataTransfer });
    fireEvent.drop(vehicleRow, { dataTransfer });
    await waitFor(() => expect(names(store.workspaceState().data, 'v2')).toBe('Delta,Alpha'));
    expect(order()).toEqual(['Charlie', 'Bravo']);
  });

  it('renames, adds and removes vehicles with clear errors and a confirmation', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    const name = within(route()).getByLabelText('Vehicle name');
    await user.clear(name);
    expect(await within(route()).findByRole('alert')).toHaveTextContent('Enter a name for the vehicle.');
    await user.type(name, 'Van B');
    expect(within(route()).getByRole('alert')).toHaveTextContent('A vehicle called Van B already exists.');
    await user.clear(name);
    await user.type(name, 'North van');
    await waitFor(() => expect(store.workspaceState().data?.vehicles[0].name).toBe('North van'));
    expect(await screen.findByRole('region', { name: 'Route for North van' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('New vehicle name'), 'north VAN');
    await user.click(screen.getByRole('button', { name: 'Add vehicle' }));
    expect(screen.getByText('A vehicle called north VAN already exists.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New vehicle name'));
    await user.type(screen.getByLabelText('New vehicle name'), 'Bike');
    await user.click(screen.getByRole('button', { name: 'Add vehicle' }));
    expect(store.workspaceState().data?.vehicles.map((vehicle) => vehicle.name)).toEqual(['North van', 'Van B', 'Bike']);

    await user.click(screen.getByRole('button', { name: 'Remove North van' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove North van' });
    expect(within(dialog).getByText('3 stops will have no vehicle, and their order on North van is lost.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Remove vehicle' }));
    expect(store.workspaceState().data?.vehicles.map((vehicle) => vehicle.name)).toEqual(['Van B', 'Bike']);
    expect(screen.getByRole('region', { name: 'Stops without a vehicle' })).toHaveTextContent('Alpha');
  });
});

describe('plan settings and time windows', () => {
  it('changes speed and keeps the last good value when a bad one is typed', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    const speed = screen.getByLabelText('Average speed (km/h)');
    const driving = () => within(route()).getByText('Driving time').nextElementSibling?.textContent ?? '';
    const before = driving();
    await user.clear(speed);
    await user.type(speed, '60');
    await waitFor(() => expect(store.workspaceState().data?.settings.speedKmh).toBe(60));
    expect(driving()).not.toBe(before);
    await user.clear(speed);
    await user.type(speed, '3');
    expect(await screen.findByText('Enter a speed in km/h from 5 to 130.')).toBeInTheDocument();
    expect(store.workspaceState().data?.settings.speedKmh).toBe(60);
    await user.tab();
    expect(speed).toHaveValue(60);
  });

  it('shows a late arrival as a warning with the minutes, in the list, the vehicle row, the table and the status bar', async () => {
    const { user } = await setup(TWO_VEHICLES);
    await user.click(screen.getByRole('button', { name: /^Van B/ }));
    const late = within(route()).getAllByText(/^Late: Arrives \d\d:\d\d, \d+ min after the window closes at 08:02$/);
    expect(late).toHaveLength(1);
    expect(within(route()).getByText(/1 stop arrives after the time window closes/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Vehicles' })).getByText('1 late arrival')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toHaveTextContent('1 late arrival');
    await user.click(screen.getByRole('button', { name: 'Table' }));
    expect(within(screen.getByRole('table')).getByText(/^Late: Arrives/)).toBeInTheDocument();
  });

  it('shows totals for distance, driving time and finish time', async () => {
    await setup(TWO_VEHICLES);
    const totals = within(route());
    expect(totals.getByText('Distance').nextElementSibling).toHaveTextContent(/^\d+\.\d km$/);
    expect(totals.getByText('Driving time').nextElementSibling).toHaveTextContent(/min$/);
    expect(totals.getByText('Back at depot').nextElementSibling).toHaveTextContent(/^\d\d:\d\d$/);
  });

  it('plans routes with a before and after distance', async () => {
    const { user, store } = await setup(`name,lat,lng,vehicle\nDepot,59.40,24.70,\nFar,59.40,24.90,V\nNear,59.40,24.71,V\nMid,59.40,24.80,V`);
    await user.click(screen.getByRole('button', { name: 'Plan routes' }));
    expect(screen.getByRole('status')).toHaveTextContent(/Planned 1 route: \d+\.\d km, was \d+\.\d km\./);
    expect(names(store.workspaceState().data, 'v1')).toBe('Near,Mid,Far');
  });
});

describe('exports and backup', () => {
  it('exports the CSV and GPX and clears the backup reminder after the CSV', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    const bar = screen.getByRole('contentinfo');
    expect(bar).toHaveTextContent('Changes are only in this browser. Export the plan as CSV to keep a copy.');
    await user.click(screen.getByRole('button', { name: 'Export GPX' }));
    expect(downloadFile).toHaveBeenCalledWith('logiroute-plan.gpx', expect.stringContaining('<rte>'), 'application/gpx+xml');
    expect(bar).toHaveTextContent('Changes are only in this browser');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(downloadFile).toHaveBeenLastCalledWith('logiroute-plan.csv', expect.stringContaining('vehicle,sequence,name,lat,lng'), 'text/csv;charset=utf-8');
    await waitFor(() => expect(bar).toHaveTextContent('Saved in this browser'));
    expect(store.workspaceState().data?.unbacked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Move Charlie up' }));
    expect(bar).toHaveTextContent('Changes are only in this browser');
  });
});

describe('clearing and unreadable data', () => {
  it('asks before clearing, says what is deleted, and returns focus to the button when cancelled', async () => {
    const { user, store } = await setup(TWO_VEHICLES);
    const open = screen.getByRole('button', { name: 'Clear workspace' });
    await user.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Clear workspace' });
    expect(within(dialog).getByText(/deletes the 4 stops and 2 vehicles saved in this browser/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
    expect(store.workspaceState().data).not.toBeNull();
    await user.click(open);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    await waitFor(() => expect(store.workspaceState().data).toBeNull());
    expect(await screen.findByRole('heading', { name: 'Your workspace is empty' })).toBeInTheDocument();
  });

  it('explains saved data that cannot be read and still lets it be cleared', async () => {
    const { user, store } = await setup('unreadable');
    expect(screen.getByRole('heading', { name: 'Your saved workspace cannot be read' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The saved workspace in this browser cannot be read (vehicles: expected a list, got nothing).');
    await user.click(screen.getByRole('button', { name: 'Clear workspace' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    expect(await screen.findByRole('heading', { name: 'Your workspace is empty' })).toBeInTheDocument();
    expect(store.workspaceState().loadError).toBe('');
  });
});

describe('accessibility', () => {
  it('has no violations in the empty state and the unreadable state', async () => {
    const { view } = await setup();
    expect(await axe(view.container)).toHaveNoViolations();
    cleanup();
    vi.resetModules();
    vi.stubGlobal('indexedDB', new IDBFactory());
    const unreadable = await setup('unreadable');
    expect(await axe(unreadable.view.container)).toHaveNoViolations();
  });

  it('has no violations on the map, the table, the import dialog with results and both confirmations', async () => {
    const { user, view } = await setup(TWO_VEHICLES);
    expect(await axe(view.container)).toHaveNoViolations();
    await user.click(screen.getByRole('button', { name: 'Table' }));
    expect(await axe(view.container)).toHaveNoViolations();
    await user.click(screen.getAllByRole('button', { name: 'Import stops' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Import stops' });
    await user.upload(within(dialog).getByLabelText('CSV file'), fileOf('a.csv', 'name,lat,lng\nA,59.1,24.1\nB,59.2,24.2\nC,59.3,24.3\nD,x,24.4'));
    await within(dialog).findByText('1 row will be skipped:');
    expect(await axe(view.container)).toHaveNoViolations();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Clear workspace' }));
    expect(await axe(view.container)).toHaveNoViolations();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Remove Van A' }));
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it('keeps its scroll areas reachable by keyboard and named', async () => {
    const { user, view } = await setup(TWO_VEHICLES);
    const map = view.container.querySelector('.map-body');
    expect(map?.getAttribute('role')).toBe('region');
    expect(map?.getAttribute('tabindex')).toBe('0');
    expect(map?.getAttribute('aria-label')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Table' }));
    const scroller = view.container.querySelector('.table-scroll');
    expect(scroller?.getAttribute('role')).toBe('region');
    expect(scroller?.getAttribute('tabindex')).toBe('0');
    expect(scroller?.getAttribute('aria-label')).toBeTruthy();
    const side = view.container.querySelector('.side');
    expect(side?.getAttribute('tabindex')).toBe('0');
    expect(side?.getAttribute('aria-label')).toBeTruthy();
    await act(async () => undefined);
  });
});

describe('saving in this browser', () => {
  afterEach(() => {
    vi.doUnmock('../local/workspace');
    Reflect.deleteProperty(navigator, 'storage');
  });

  it('says plainly whether the browser agreed to keep the workspace', async () => {
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist: vi.fn(async () => true) } });
    const { user } = await setup(TWO_VEHICLES);
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const bar = screen.getByRole('contentinfo');
    await waitFor(() => expect(bar).toHaveTextContent('Saved in this browser. The browser will keep it until you clear site data.'));
    expect(screen.getByText(/Saved only in this browser\. The browser will keep it/)).toBeInTheDocument();
  });

  it('says the browser may clear it when the browser refuses or cannot promise', async () => {
    const { user } = await setup(TWO_VEHICLES);
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(screen.getByRole('contentinfo')).toHaveTextContent('This browser cannot promise to keep it'));
  });

  it('announces a failed save, keeps the plan on screen and still exports it', async () => {
    vi.doMock('../local/workspace', async (original) => ({
      ...(await original<typeof import('../local/workspace')>()),
      saveWorkspace: vi.fn().mockRejectedValue(new DOMException('The quota has been exceeded.', 'QuotaExceededError')),
    }));
    const { user } = await setup(TWO_VEHICLES);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Browser storage is full');
    expect(alert).toHaveTextContent('Export the plan as CSV');
    expect(screen.getByRole('region', { name: /^Route for / })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(downloadFile).toHaveBeenCalledWith('logiroute-plan.csv', expect.stringContaining('Alpha'), 'text/csv;charset=utf-8');
  });
});

describe('focus after a removal', () => {
  it('moves focus to the Vehicles heading when a vehicle is removed, and to the empty heading when the workspace is cleared', async () => {
    const { user } = await setup(TWO_VEHICLES);
    await user.click(screen.getByRole('button', { name: /^Remove Van A$/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove vehicle' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Vehicles' }));

    await user.click(screen.getByRole('button', { name: 'Clear workspace' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear workspace' }));
    const heading = await screen.findByRole('heading', { name: 'Your workspace is empty' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('still returns focus to the button that opened the question when it is cancelled', async () => {
    const { user } = await setup(TWO_VEHICLES);
    const open = screen.getByRole('button', { name: /^Remove Van A$/ });
    await user.click(open);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(open).toHaveFocus();
  });
});
