// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLAN_SETTINGS } from '../../../shared/planner';
import { parseStopsCsv } from '../../../shared/stops';
import { workspaceFromImport } from '../../../shared/workspace';

const FILE = 'name,lat,lng,vehicle\nDepot,59.4,24.7,\nA,59.41,24.71,V1\nB,59.42,24.72,V1';
const sample = () => workspaceFromImport(parseStopsCsv(FILE, 'f.csv'), DEFAULT_PLAN_SETTINGS, false);

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('stop workspace store', () => {
  it('starts in sample mode with no workspace and reports ready', async () => {
    const store = await import('../local/stopWorkspace');
    expect(store.workspaceState().ready).toBe(false);
    await store.initializeWorkspace();
    expect(store.workspaceState()).toMatchObject({ ready: true, mode: 'sample', data: null, loadError: '', storageError: '' });
  });

  it('saves an import, switches to the workspace and keeps both after a reload', async () => {
    let store = await import('../local/stopWorkspace');
    await store.replaceWorkspace(sample());
    expect(store.workspaceState()).toMatchObject({ mode: 'workspace', saveState: 'saved' });
    vi.resetModules();
    store = await import('../local/stopWorkspace');
    await store.initializeWorkspace();
    expect(store.workspaceState().mode).toBe('workspace');
    expect(store.workspaceState().data?.stops.map((stop) => stop.name)).toEqual(['Depot', 'A', 'B']);
  });

  it('keeps the workspace when the mode goes back to sample data and when sample data is reset', async () => {
    const store = await import('../local/stopWorkspace');
    await store.replaceWorkspace(sample());
    await store.chooseWorkspaceMode('sample');
    expect(store.workspaceState().mode).toBe('sample');
    expect(store.workspaceState().data?.stops).toHaveLength(3);
    // The demo backend keeps its own memory; resetting it never reaches this store.
    const { createDemoBackend } = await import('../demo/demoBackend');
    createDemoBackend().reset();
    vi.resetModules();
    const again = await import('../local/stopWorkspace');
    await again.initializeWorkspace();
    expect(again.workspaceState()).toMatchObject({ mode: 'sample' });
    expect(again.workspaceState().data?.stops).toHaveLength(3);
  });

  it('saves edits in order with revision checks and marks the backup state', async () => {
    const store = await import('../local/stopWorkspace');
    await store.replaceWorkspace(sample());
    const first = store.updateWorkspace((data) => ({ ...data, settings: { ...data.settings, speedKmh: 40 }, unbacked: true }));
    const second = store.updateWorkspace((data) => ({ ...data, settings: { ...data.settings, speedKmh: 50 }, unbacked: true }));
    expect(store.workspaceState().saveState).toBe('saving');
    await Promise.all([first, second]);
    expect(store.workspaceState()).toMatchObject({ saveState: 'saved', notice: '' });
    await store.markBackedUp();
    expect(store.workspaceState().data?.unbacked).toBe(false);
    vi.resetModules();
    const again = await import('../local/stopWorkspace');
    await again.initializeWorkspace();
    expect(again.workspaceState().data?.settings.speedKmh).toBe(50);
    expect(again.workspaceState().data?.unbacked).toBe(false);
  });

  it('shows the latest saved version and says so when another tab saved first', async () => {
    const store = await import('../local/stopWorkspace');
    await store.replaceWorkspace(sample());
    vi.resetModules();
    const raw = await import('../local/workspace');
    const latest = { ...sample(), sourceName: 'other tab' };
    const other = await raw.loadWorkspace();
    await raw.saveWorkspace(latest, { expectedRevision: other!.revision });
    await store.updateWorkspace((data) => ({ ...data, unbacked: true, sourceName: 'this tab' }));
    expect(store.workspaceState().notice).toBe('The workspace was changed in another tab, so this change was not saved. The latest saved version is shown.');
    expect(store.workspaceState().data?.sourceName).toBe('other tab');
    expect(store.workspaceState().saveState).toBe('saved');
    store.dismissNotice();
    expect(store.workspaceState().notice).toBe('');
  });

  it('picks up a save from another tab and reports it', async () => {
    const store = await import('../local/stopWorkspace');
    await store.replaceWorkspace(sample());
    vi.resetModules();
    const raw = await import('../local/workspace');
    const current = await raw.loadWorkspace();
    await raw.saveWorkspace({ ...sample(), sourceName: 'changed elsewhere' }, { expectedRevision: current!.revision });
    await vi.waitFor(() => expect(store.workspaceState().data?.sourceName).toBe('changed elsewhere'));
    expect(store.workspaceState().notice).toContain('Another tab changed this workspace');
    store.stopWorkspaceListening();
  });

  it('reports saved data it cannot read, names the problem and clears it on request', async () => {
    const raw = await import('../local/workspace');
    await raw.saveWorkspace({ version: 1, vehicles: [], stops: [{ id: 's1', name: 'A', lat: 99, lng: 1, vehicleId: null }], depotId: 's1' });
    await raw.saveMode('workspace');
    vi.resetModules();
    const store = await import('../local/stopWorkspace');
    await store.initializeWorkspace();
    expect(store.workspaceState()).toMatchObject({ ready: true, mode: 'workspace', data: null });
    expect(store.workspaceState().loadError).toBe('The saved workspace in this browser cannot be read (stops[0].lat: expected a number from -90 to 90, got 99). Clear it to start again, or import a stops file to replace it.');
    await store.removeWorkspace();
    expect(store.workspaceState().loadError).toBe('');
    await store.replaceWorkspace(sample());
    expect(store.workspaceState().data?.stops).toHaveLength(3);
  });

  it('reports a record in an unknown format as unreadable', async () => {
    const raw = await import('../local/workspace');
    await raw.saveWorkspace('not a workspace');
    vi.resetModules();
    const store = await import('../local/stopWorkspace');
    await store.initializeWorkspace();
    expect(store.workspaceState().loadError).toContain('workspace: expected an object, got "not a workspace"');
  });

  it('stays on sample data and says why when browser storage cannot open', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('blocked by the browser'); } });
    const store = await import('../local/stopWorkspace');
    await store.initializeWorkspace();
    expect(store.workspaceState().storageError).toContain('Browser storage is not available (blocked by the browser)');
    await store.chooseWorkspaceMode('workspace');
    expect(store.workspaceState().mode).toBe('sample');
    expect(store.workspaceState().notice).toContain('Stops cannot be saved in this browser');
    await expect(store.replaceWorkspace(sample())).rejects.toThrow('Browser storage is not available');
  });
});
