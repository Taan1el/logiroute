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

/** Whether the browser agreed to keep the data when space runs low. Unknown until the first save. */
export type Persistence = 'unknown' | 'granted' | 'denied' | 'unsupported';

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
  persistence: Persistence;
  /** Short message about something that happened outside this tab's own actions. */
  notice: string;
}

const initial: StopWorkspaceState = { ready: false, mode: 'sample', data: null, loadError: '', storageError: '', saveState: 'saved', saveError: '', persistence: 'unknown', notice: '' };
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

/** A full disk or an exhausted browser quota, as the browsers name it. */
function isQuotaError(error: unknown): boolean {
  const named = error as { name?: unknown; code?: unknown } | null;
  return typeof named === 'object' && named !== null && (named.name === 'QuotaExceededError' || named.code === 22);
}

/** What to tell the person when a save fails. The change is still on screen, so the way out is a backup. */
function saveFailureText(error: unknown): string {
  if (isQuotaError(error)) {
    return 'Browser storage is full, so your last change is shown here but was not saved. Export the plan as CSV to keep a copy, free space in this browser, then make the change again.';
  }
  return `Your last change is shown here but was not saved (${message(error, 'storage failed')}). Export the plan as CSV to keep a copy, then make the change again.`;
}

let persistenceAsked = false;

/** Asks the browser once to keep the workspace when storage runs low, and records the answer. */
async function requestPersistence(): Promise<void> {
  if (persistenceAsked) return;
  persistenceAsked = true;
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage || typeof storage.persist !== 'function') {
    publish({ persistence: 'unsupported' });
    return;
  }
  try {
    publish({ persistence: (await storage.persist()) ? 'granted' : 'denied' });
  } catch {
    publish({ persistence: 'denied' });
  }
}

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
    publish({ notice: isQuotaError(error) ? 'Browser storage is full, so the choice was not saved. Export the plan as CSV, then free space in this browser.' : `The choice could not be saved in this browser (${message(error, 'storage failed')}).` });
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
      void requestPersistence();
    } catch (error) {
      if (error instanceof WorkspaceConflictError) {
        try { await readAll(); } catch { /* the notice below is the one to show */ }
        publish({ saveState: 'saved', saveError: '', notice: error.message });
        return;
      }
      publish({ saveState: 'error', saveError: saveFailureText(error) });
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

/** Test helper: lets the next save ask the browser for persistence again. */
export function resetPersistenceRequest(): void {
  persistenceAsked = false;
}

/** Test helper: stops listening to other tabs. */
export function stopWorkspaceListening(): void {
  stopListening?.();
  stopListening = undefined;
}
