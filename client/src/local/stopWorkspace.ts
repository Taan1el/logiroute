import { checkWorkspaceData, emptyWorkspace, type WorkspaceData } from '../../../shared/workspace.js';
import {
  clearWorkspace,
  loadMode,
  loadWorkspace,
  saveMode,
  saveWorkspace,
  SavedWorkspaceError,
  subscribeToOtherTabs,
  WorkspaceConflictError,
  type WorkspaceMode,
} from './workspace.js';

export type { WorkspaceMode } from './workspace.js';

export type SaveState = 'saved' | 'saving' | 'error';

export interface StopWorkspaceState {
  ready: boolean;
  mode: WorkspaceMode;
  /** Null until stops are imported. */
  data: WorkspaceData | null;
  /** Set when a workspace is saved but cannot be read. Clearing it, or importing, starts again. */
  loadError: string;
  /** Set when browser storage cannot be opened at all. */
  storageError: string;
  saveState: SaveState;
  saveError: string;
  /** Short message about something that happened outside this tab's own actions. */
  notice: string;
}

const initial: StopWorkspaceState = { ready: false, mode: 'sample', data: null, loadError: '', storageError: '', saveState: 'saved', saveError: '', notice: '' };
let state: StopWorkspaceState = initial;
let revision: number | undefined;
let ready: Promise<void> | undefined;
let stopListening: (() => void) | undefined;
let queue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

export function subscribeWorkspace(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A new object whenever anything changes, so it can be used with useSyncExternalStore. */
export function workspaceState(): StopWorkspaceState { return state; }

function publish(patch: Partial<StopWorkspaceState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

const message = (error: unknown, fallback: string): string => (error instanceof Error && error.message ? error.message : fallback);

async function readAll(): Promise<void> {
  const [mode, saved] = await Promise.all([loadMode(), loadWorkspace<unknown>()]);
  if (!saved) {
    revision = undefined;
    publish({ ready: true, mode, data: null, loadError: '', storageError: '' });
    return;
  }
  const checked = checkWorkspaceData(saved.data);
  if (!checked.ok) {
    throw new SavedWorkspaceError(`The saved workspace in this browser cannot be read (${checked.message}). Clear it to start again, or import a stops file to replace it.`);
  }
  revision = saved.revision;
  publish({ ready: true, mode, data: checked.data, loadError: '', storageError: '' });
}

/** Another tab saved the workspace: take its version. Edits made here are already saved, so none are lost. */
async function followOtherTab(): Promise<void> {
  try {
    // Wait for this tab's own saves, so their screen state is not replaced by an older stored one.
    await queue;
    const before = revision;
    await readAll();
    if (revision !== before) publish({ notice: 'Another tab changed this workspace. This tab now shows the latest saved version.' });
  } catch {
    // The next explicit read reports the problem.
  }
}

export function initializeWorkspace(): Promise<void> {
  ready ??= (async () => {
    try {
      await readAll();
    } catch (error) {
      if (error instanceof SavedWorkspaceError) {
        const mode = await loadMode().catch(() => 'sample' as const);
        publish({ ready: true, mode, data: null, loadError: error.message });
      } else {
        publish({ ready: true, mode: 'sample', data: null, storageError: `Browser storage is not available (${message(error, 'it could not be opened')}). Stops cannot be saved in this browser.` });
      }
    }
    stopListening ??= subscribeToOtherTabs(() => { void followOtherTab(); });
  })();
  return ready;
}

export function dismissNotice(): void {
  if (state.notice) publish({ notice: '' });
}

/** Switches between sample data and the workspace. The workspace needs browser storage; without it the page stays on the sample. */
export async function chooseWorkspaceMode(next: WorkspaceMode): Promise<void> {
  await initializeWorkspace();
  if (next === 'workspace' && state.storageError) {
    publish({ notice: state.storageError });
    return;
  }
  try {
    await saveMode(next);
  } catch (error) {
    publish({ notice: `The choice could not be saved in this browser (${message(error, 'storage failed')}).` });
    return;
  }
  publish({ mode: next, notice: '' });
}

function enqueue(work: () => Promise<void>): Promise<void> {
  const result = queue.then(work);
  queue = result.catch(() => undefined);
  return result;
}

/** Saves `next` once earlier saves are done. A refused write (another tab saved first) shows the latest version instead. */
function persist(next: WorkspaceData, mode?: WorkspaceMode): Promise<void> {
  return enqueue(async () => {
    try {
      revision = await saveWorkspace(next, { ...(revision === undefined ? {} : { expectedRevision: revision }), ...(mode ? { mode } : {}) });
      if (state.data === next) publish({ saveState: 'saved', saveError: '' });
    } catch (error) {
      if (error instanceof WorkspaceConflictError) {
        try { await readAll(); } catch { /* the notice below is the one to show */ }
        publish({ saveState: 'saved', saveError: '', notice: error.message });
        return;
      }
      publish({ saveState: 'error', saveError: `Your last change is shown here but was not saved (${message(error, 'storage failed')}).` });
    }
  });
}

/** Starts or replaces the workspace with `data`, and switches to it. */
export async function replaceWorkspace(data: WorkspaceData): Promise<void> {
  await initializeWorkspace();
  if (state.storageError) throw new Error(state.storageError);
  // An import can replace an unreadable saved workspace, so no revision is expected.
  if (state.loadError) revision = undefined;
  publish({ data, mode: 'workspace', loadError: '', saveState: 'saving', notice: '' });
  await persist(data, 'workspace');
}

/** Applies a change to the latest data and saves it. Does nothing when the workspace is empty and the change keeps it so. */
export function updateWorkspace(change: (current: WorkspaceData) => WorkspaceData): Promise<void> {
  const current = state.data ?? emptyWorkspace();
  const next = change(current);
  if (next === current) return Promise.resolve();
  publish({ data: next, saveState: 'saving' });
  return persist(next);
}

/** Records that the plan was written to a file, so the backup reminder goes away. */
export function markBackedUp(): Promise<void> {
  const current = state.data;
  if (!current || !current.unbacked) return Promise.resolve();
  return updateWorkspace((data) => ({ ...data, unbacked: false }));
}

/** Deletes the saved workspace. It also works when the saved data cannot be read. */
export async function removeWorkspace(): Promise<void> {
  await initializeWorkspace();
  await enqueue(async () => {
    revision = await clearWorkspace();
  });
  publish({ ready: true, data: null, loadError: '', saveState: 'saved', saveError: '', notice: '' });
}

/** Test helper: stops listening to other tabs. */
export function stopWorkspaceListening(): void {
  stopListening?.();
  stopListening = undefined;
}
