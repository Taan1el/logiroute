import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, Plus, Route, Trash2, TriangleAlert, Upload } from 'lucide-react';
import { DEFAULT_PLAN_SETTINGS, TWO_OPT_MAX_STOPS, type PlanSettings } from '../../../shared/planner';
import { planToCsv, planToGpx, vehicleDirections } from '../../../shared/planExport';
import { formatClock, formatDuration, parseStopsCsv } from '../../../shared/stops';
import {
  addVehicle, buildPlan, checkVehicleName, moveStop, placeStop, planAllRoutes, removeVehicle, renameVehicle, setDepot,
  workspaceFromImport, type WorkspaceData,
} from '../../../shared/workspace';
import { EXAMPLE_STOPS_CSV } from '../local/exampleStops';
import { downloadFile } from '../local/files';
import { markBackedUp, removeWorkspace, replaceWorkspace, updateWorkspace } from '../local/stopWorkspace';
import { useWorkspaceState } from '../local/useWorkspaceState';
import { formatKm, pluralize } from '../utils/format';
import { CommittedField } from './CommittedField';
import { ConfirmDialog } from './ConfirmDialog';
import { ImportStopsDialog } from './ImportStopsDialog';
import { PlanMap } from './PlanMap';
import { PlanSettingsForm } from './PlanSettingsForm';
import { PlanTable } from './PlanTable';
import { StopList } from './StopList';

const TOAST_MS = 4000;

type MapView = 'map' | 'table';
type Confirm = { kind: 'clear' } | { kind: 'remove-vehicle'; vehicleId: string } | null;

/** Said after the save state once the browser has answered the request to keep the data. */
const PERSISTENCE_TEXT = {
  unknown: '',
  granted: '. The browser will keep it until you clear site data.',
  denied: '. The browser may clear it when space runs low, so export a copy now and then.',
  unsupported: '. This browser cannot promise to keep it, so export a copy now and then.',
} as const;

/** The planner: the workspace's stops on a fitted map, the order of each vehicle's route, and the exports. */
export const PlannerView: React.FC = () => {
  const state = useWorkspaceState();
  const data = state.data;
  const plan = useMemo(() => (data ? buildPlan(data) : null), [data]);

  const [view, setView] = useState<MapView>('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropVehicleId, setDropVehicleId] = useState<string | null>(null);
  const [newVehicle, setNewVehicle] = useState('');
  const [newVehicleError, setNewVehicleError] = useState('');
  const [actionError, setActionError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusRequest = useRef<{ stopId: string; kind: 'up' | 'down' } | null>(null);
  // Where focus goes once a removal has been rendered, because the button that opened the question may be gone.
  const focusAfterRemoval = useRef<'vehicles' | 'empty' | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  // After a stop moves, keep keyboard focus on a move button of that stop.
  useEffect(() => {
    const request = focusRequest.current;
    if (!request) return;
    focusRequest.current = null;
    const wanted = document.querySelector<HTMLButtonElement>(`[data-move="${request.kind}:${request.stopId}"]:not(:disabled)`);
    const other = document.querySelector<HTMLButtonElement>(`[data-move="${request.kind === 'up' ? 'down' : 'up'}:${request.stopId}"]:not(:disabled)`);
    (wanted ?? other)?.focus();
  }, [data]);

  useEffect(() => {
    const target = focusAfterRemoval.current;
    if (!target) return;
    if (target === 'empty' && (state.loadError || (data && data.stops.length > 0))) return;
    focusAfterRemoval.current = null;
    document.getElementById(target === 'vehicles' ? 'vehicles-heading' : 'empty-title')?.focus();
  }, [data, state.loadError]);

  const edit = (change: (current: WorkspaceData) => WorkspaceData, message?: string) => {
    setActionError('');
    if (message) showToast(message);
    void updateWorkspace(change);
  };

  const vehicles = data?.vehicles ?? [];
  const activeId = selectedId && vehicles.some((vehicle) => vehicle.id === selectedId)
    ? selectedId
    : (plan?.routes.find((route) => route.schedule.stops.length > 0)?.vehicle.id ?? vehicles[0]?.id ?? null);
  const activeRoute = plan?.routes.find((route) => route.vehicle.id === activeId) ?? null;
  const hasStops = (plan?.stopCount ?? 0) > 0;

  const doImport = async (parsed: ReturnType<typeof parseStopsCsv>, planRoutes: boolean) => {
    const next = workspaceFromImport(parsed, data?.settings ?? DEFAULT_PLAN_SETTINGS, planRoutes);
    await replaceWorkspace(next);
    setSelectedId(null);
    setImportOpen(false);
    const skipped = parsed.skippedRows > 0 ? ` Skipped ${pluralize(parsed.skippedRows, 'row')}.` : '';
    showToast(`Imported ${pluralize(parsed.stops.length - 1, 'stop')} into ${pluralize(next.vehicles.length, 'vehicle')}.${skipped}`);
  };

  const useExample = () => {
    setActionError('');
    const parsed = parseStopsCsv(EXAMPLE_STOPS_CSV, 'the example stops');
    replaceWorkspace(workspaceFromImport(parsed, DEFAULT_PLAN_SETTINGS, true))
      .then(() => showToast(`Loaded ${pluralize(parsed.stops.length - 1, 'example stop')}.`))
      .catch((error: unknown) => setActionError(error instanceof Error ? error.message : 'The example stops could not be saved.'));
  };

  const planRoutes = () => {
    if (!data || !plan) return;
    const next = planAllRoutes(data);
    const after = buildPlan(next);
    const routes = after.routes.filter((route) => route.schedule.stops.length > 0).length;
    const long = after.routes.some((route) => route.schedule.stops.length > TWO_OPT_MAX_STOPS);
    const change = plan.totalKm > 0 ? `, was ${plan.totalKm.toFixed(1)} km` : '';
    edit(() => next, `Planned ${pluralize(routes, 'route')}: ${after.totalKm.toFixed(1)} km${change}.${long ? ' Routes over 800 stops were ordered nearest first only.' : ''}`);
  };

  const exportCsv = () => {
    if (!plan || !data) return;
    downloadFile('logiroute-plan.csv', planToCsv(plan), 'text/csv;charset=utf-8');
    void markBackedUp();
    showToast('Exported logiroute-plan.csv. It can be imported again.');
  };
  const exportGpx = () => {
    if (!plan || !data) return;
    downloadFile('logiroute-plan.gpx', planToGpx(plan, data.settings.returnToDepot), 'application/gpx+xml');
    showToast('Exported logiroute-plan.gpx with one route per vehicle.');
  };

  const move = (stopId: string, direction: -1 | 1) => {
    const stop = data?.stops.find((candidate) => candidate.id === stopId);
    focusRequest.current = { stopId, kind: direction === -1 ? 'up' : 'down' };
    edit((current) => moveStop(current, stopId, direction), stop ? `Moved ${stop.name} ${direction === -1 ? 'up' : 'down'}.` : undefined);
  };
  const moveToVehicle = (stopId: string, vehicleId: string | null) => {
    const stop = data?.stops.find((candidate) => candidate.id === stopId);
    const target = vehicles.find((vehicle) => vehicle.id === vehicleId);
    edit((current) => placeStop(current, stopId, vehicleId, null), stop ? `Moved ${stop.name} to ${target ? target.name : 'no vehicle'}.` : undefined);
  };
  const dropOnStop = (stopId: string, beforeId: string | null) => {
    const stop = data?.stops.find((candidate) => candidate.id === stopId);
    if (!activeId) return;
    edit((current) => placeStop(current, stopId, activeId, beforeId), stop ? `Moved ${stop.name}.` : undefined);
  };
  const dropOnVehicle = (event: React.DragEvent, vehicleId: string) => {
    event.preventDefault();
    const stopId = event.dataTransfer.getData('text/plain') || draggingId;
    setDropVehicleId(null);
    setDraggingId(null);
    if (stopId) moveToVehicle(stopId, vehicleId);
  };

  const addNewVehicle = (event: React.FormEvent) => {
    event.preventDefault();
    if (!data) return;
    const problem = checkVehicleName(data, newVehicle);
    if (problem) {
      setNewVehicleError(problem);
      return;
    }
    setNewVehicleError('');
    edit((current) => addVehicle(current, newVehicle), `Added ${newVehicle.trim()}.`);
    setNewVehicle('');
  };

  const removeTarget = confirm?.kind === 'remove-vehicle' ? vehicles.find((vehicle) => vehicle.id === confirm.vehicleId) : undefined;
  const removeTargetStops = removeTarget && plan ? (plan.routes.find((route) => route.vehicle.id === removeTarget.id)?.schedule.stops.length ?? 0) : 0;

  const copyLink = (url: string) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard) {
      showToast('This browser does not allow copying here. Select the link and copy it.');
      return;
    }
    clipboard.writeText(url).then(() => showToast('Link copied.'), () => showToast('The link could not be copied.'));
  };

  const empty = !data || data.stops.length === 0;

  return (
    <div className="app app-planner">
      <header className="top">
        <div className="top-title">
          <h1>LogiRoute</h1>
          <p>Plan the stop order for each vehicle from your own list of stops.</p>
        </div>
        <div className="top-actions">
          <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>
            <Upload size={16} strokeWidth={1.75} aria-hidden="true" />
            Import stops
          </button>
          <button type="button" className="btn btn-secondary" disabled={!hasStops} onClick={planRoutes}>
            <Route size={16} strokeWidth={1.75} aria-hidden="true" />
            Plan routes
          </button>
          <button type="button" className="btn btn-secondary" disabled={!hasStops} onClick={exportCsv}>
            <Download size={16} strokeWidth={1.75} aria-hidden="true" />
            Export CSV
          </button>
          <button type="button" className="btn btn-secondary" disabled={!hasStops} onClick={exportGpx}>
            <Download size={16} strokeWidth={1.75} aria-hidden="true" />
            Export GPX
          </button>
        </div>
      </header>

      {state.loadError && (
        <section className="stage-message" aria-labelledby="unreadable-title">
          <h2 id="unreadable-title">Your saved workspace cannot be read</h2>
          <p role="alert" className="form-error">{state.loadError}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>Import stops</button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm({ kind: 'clear' })}>Clear workspace</button>
          </div>
        </section>
      )}

      {!state.loadError && empty && (
        <section className="stage-message" aria-labelledby="empty-title">
          <h2 id="empty-title" tabIndex={-1}>Your workspace is empty</h2>
          <p>
            Import a CSV file with a name, a latitude and a longitude for every stop. Add a vehicle column to give stops to vehicles, and window_start, window_end and service_minutes to plan around delivery windows. Everything stays in this browser.
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>Import stops</button>
            <button type="button" className="btn btn-secondary" onClick={useExample}>Use example stops</button>
          </div>
          {actionError && <p role="alert" className="form-error">{actionError}</p>}
        </section>
      )}

      {!state.loadError && !empty && data && plan && (
        <main className="stage">
          <section className="map-pane" aria-labelledby="map-heading">
            <div className="map-toolbar">
              <h2 id="map-heading">Routes</h2>
              <div className="map-tools">
                <fieldset className="segmented">
                  <legend className="sr-only">Route view</legend>
                  <button type="button" className={view === 'map' ? 'seg seg-on' : 'seg'} aria-pressed={view === 'map'} onClick={() => setView('map')}>
                    Map
                  </button>
                  <button type="button" className={view === 'table' ? 'seg seg-on' : 'seg'} aria-pressed={view === 'table'} onClick={() => setView('table')}>
                    Table
                  </button>
                </fieldset>
              </div>
            </div>
            <div
              className="map-body"
              {...(view === 'map' ? { tabIndex: 0, role: 'region', 'aria-label': 'Route map, scrolls sideways on narrow screens' } : {})}
            >
              {view === 'map' ? <PlanMap plan={plan} selectedVehicleId={activeId} returnToDepot={data.settings.returnToDepot} /> : <PlanTable plan={plan} />}
            </div>
            <ul className="legend">
              <li className="legend-route">Planned route</li>
              <li className="legend-stop">Stop number is the visit order</li>
              <li className="legend-depot">Depot</li>
              <li className="legend-pending">Stop without a vehicle</li>
            </ul>
          </section>

          <aside className="side" aria-label="Planner details" tabIndex={0}>
            <section aria-labelledby="route-heading">
              <h2 id="route-heading">{activeRoute ? `Route for ${activeRoute.vehicle.name}` : 'Route'}</h2>
              {activeRoute ? (
                <>
                  <CommittedField
                    key={activeRoute.vehicle.id}
                    label="Vehicle name"
                    value={activeRoute.vehicle.name}
                    maxLength={60}
                    onCommit={(text) => {
                      const problem = checkVehicleName(data, text, activeRoute.vehicle.id);
                      if (problem) return problem;
                      edit((current) => renameVehicle(current, activeRoute.vehicle.id, text));
                      return null;
                    }}
                  />
                  <dl className="totals">
                    <div>
                      <dt>Distance</dt>
                      <dd className="mono">{formatKm(activeRoute.schedule.totalKm)}</dd>
                    </div>
                    <div>
                      <dt>Driving time</dt>
                      <dd className="mono">{formatDuration(activeRoute.schedule.driveMinutes)}</dd>
                    </div>
                    <div>
                      <dt>{data.settings.returnToDepot ? 'Back at depot' : 'Finish'}</dt>
                      <dd className="mono">{activeRoute.schedule.stops.length > 0 ? formatClock(activeRoute.schedule.finish) : 'No stops'}</dd>
                    </div>
                  </dl>
                  {activeRoute.schedule.lateCount > 0 && (
                    <p className="window-note window-late">
                      <TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true" />
                      {`${pluralize(activeRoute.schedule.lateCount, 'stop')} arrive${activeRoute.schedule.lateCount === 1 ? 's' : ''} after the time window closes. The plan is not changed to fit windows; reorder or move stops to fix it.`}
                    </p>
                  )}
                  {activeRoute.schedule.stops.length === 0 ? (
                    <p className="empty">{`${activeRoute.vehicle.name} has no stops. Move a stop here from another vehicle or from the stops without a vehicle.`}</p>
                  ) : (
                    <StopList
                      plan={plan}
                      route={activeRoute}
                      vehicles={vehicles}
                      returnToDepot={data.settings.returnToDepot}
                      startMinutes={data.settings.startMinutes}
                      onMove={move}
                      onMoveToVehicle={moveToVehicle}
                      onDropStop={dropOnStop}
                      draggingId={draggingId}
                      onDragging={setDraggingId}
                    />
                  )}
                  <button type="button" className="btn btn-quiet" onClick={() => setConfirm({ kind: 'remove-vehicle', vehicleId: activeRoute.vehicle.id })}>
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    {`Remove ${activeRoute.vehicle.name}`}
                  </button>
                </>
              ) : (
                <p className="empty">There is no vehicle yet. Add one below to put stops on a route.</p>
              )}
            </section>

            <section aria-labelledby="vehicles-heading">
              <h2 id="vehicles-heading" tabIndex={-1}>Vehicles</h2>
              <ul className="rows">
                {plan.routes.map(({ vehicle, schedule }) => (
                  <li
                    key={vehicle.id}
                    className={`vehicle-row${dropVehicleId === vehicle.id ? ' is-over' : ''}`}
                    onDragOver={(event) => {
                      if (!draggingId) return;
                      event.preventDefault();
                      setDropVehicleId(vehicle.id);
                    }}
                    onDragLeave={() => setDropVehicleId(null)}
                    onDrop={(event) => dropOnVehicle(event, vehicle.id)}
                  >
                    <button
                      type="button"
                      className={vehicle.id === activeId ? 'row-select row-select-on' : 'row-select'}
                      aria-pressed={vehicle.id === activeId}
                      onClick={() => setSelectedId(vehicle.id)}
                    >
                      <span className="plate">{vehicle.name}</span>
                      <span className="model mono">
                        {schedule.stops.length === 0
                          ? 'no stops'
                          : `${pluralize(schedule.stops.length, 'stop')} / ${formatKm(schedule.totalKm)} / ${formatDuration(schedule.driveMinutes)} driving / ${data.settings.returnToDepot ? 'back' : 'done'} ${formatClock(schedule.finish)}`}
                      </span>
                    </button>
                    {schedule.lateCount > 0 && (
                      <span className="window-note window-late vehicle-late">
                        <TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true" />
                        {`${pluralize(schedule.lateCount, 'late arrival')}`}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <form className="add-vehicle" onSubmit={addNewVehicle}>
                <div className="field">
                  <label htmlFor="new-vehicle">
                    <span>New vehicle name</span>
                  </label>
                  <input
                    id="new-vehicle"
                    type="text"
                    value={newVehicle}
                    maxLength={60}
                    aria-invalid={newVehicleError ? true : undefined}
                    aria-describedby={newVehicleError ? 'new-vehicle-error' : undefined}
                    onChange={(event) => {
                      setNewVehicle(event.target.value);
                      setNewVehicleError('');
                    }}
                  />
                  {newVehicleError && (
                    <span id="new-vehicle-error" className="form-error" role="alert">
                      {newVehicleError}
                    </span>
                  )}
                </div>
                <button type="submit" className="btn btn-secondary">
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                  Add vehicle
                </button>
              </form>
            </section>

            <section aria-labelledby="settings-heading">
              <h2 id="settings-heading">Plan settings</h2>
              <PlanSettingsForm
                data={data}
                onSettings={(patch: Partial<PlanSettings>) => edit((current) => ({ ...current, settings: { ...current.settings, ...patch }, unbacked: true }))}
                onDepot={(stopId) => edit((current) => setDepot(current, stopId), 'Depot changed.')}
              />
              <p className="fine">
                Plan routes orders each vehicle&apos;s stops nearest first from the depot, then improves the order with 2-opt. Distances are straight lines between coordinates, not roads, so times are estimates at the average speed.
              </p>
            </section>

            {plan.unassigned.length > 0 && (
              <section aria-labelledby="unassigned-heading">
                <h2 id="unassigned-heading">Stops without a vehicle</h2>
                <ul className="rows">
                  {plan.unassigned.map((stop) => (
                    <li key={stop.id} className="unassigned-row">
                      <span className="plate">{stop.name}</span>
                      {stop.address && <span className="model">{stop.address}</span>}
                      <label className="field">
                        <span className="sr-only">{`Vehicle for ${stop.name}`}</span>
                        <select
                          value=""
                          disabled={vehicles.length === 0}
                          onChange={(event) => event.target.value && moveToVehicle(stop.id, event.target.value)}
                        >
                          <option value="">{vehicles.length === 0 ? 'Add a vehicle first' : 'Put on a vehicle...'}</option>
                          {vehicles.map((vehicle) => (
                            <option key={vehicle.id} value={vehicle.id}>
                              {vehicle.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-labelledby="links-heading">
              <h2 id="links-heading">Directions links</h2>
              <p className="fine links-note">
                Each link opens Google Maps in a new tab with the route for one vehicle. They are plain text until you open one; LogiRoute sends nothing to Google. Routes with more than 10 stops between the ends are split into parts.
              </p>
              {plan.routes.every((route) => route.schedule.stops.length === 0) ? (
                <p className="empty">No vehicle has a stop yet.</p>
              ) : (
                <ul className="rows">
                  {plan.routes.filter((route) => route.schedule.stops.length > 0).map((route) => (
                    <li key={route.vehicle.id} className="link-row">
                      <span className="plate">{route.vehicle.name}</span>
                      <ul className="link-parts">
                        {vehicleDirections(plan, route, data.settings.returnToDepot).map((link) => (
                          <li key={link.part}>
                            <a href={link.url} target="_blank" rel="noopener noreferrer">
                              <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
                              {link.parts === 1 ? 'Open in Google Maps' : `Part ${link.part} of ${link.parts}, stops ${link.stopsFrom} to ${link.stopsTo}`}
                              <span className="sr-only">{` for ${route.vehicle.name}, opens in a new tab`}</span>
                            </a>
                            <button type="button" className="btn btn-quiet" onClick={() => copyLink(link.url)}>
                              <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
                              Copy link
                              <span className="sr-only">{` for ${route.vehicle.name}${link.parts > 1 ? ` part ${link.part}` : ''}`}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="workspace-heading">
              <h2 id="workspace-heading">Workspace</h2>
              <p className="fine">{`${data.sourceName ? `Imported from ${data.sourceName}. ` : ''}Saved only in this browser${PERSISTENCE_TEXT[state.persistence]}${state.persistence === 'unknown' ? '.' : ''}`}</p>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm({ kind: 'clear' })}>
                <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                Clear workspace
              </button>
            </section>
          </aside>
        </main>
      )}

      <footer className="statusbar">
        <span className="mono">{pluralize(plan?.stopCount ?? 0, 'stop')}</span>
        <span className="mono">{pluralize(vehicles.length, 'vehicle')}</span>
        <span className="mono">{`${(plan?.totalKm ?? 0).toFixed(1)} km planned`}</span>
        {(plan?.lateCount ?? 0) > 0 && <span className="mono window-late">{pluralize(plan?.lateCount ?? 0, 'late arrival')}</span>}
        {data?.unbacked && !state.loadError ? (
          <span className="sync">Changes are only in this browser. Export the plan as CSV to keep a copy.</span>
        ) : (
          <span className={state.saveState === 'error' ? 'sync sync-bad' : 'sync'}>
            {state.saveState === 'saving' ? 'Saving' : `Saved in this browser${PERSISTENCE_TEXT[state.persistence]}`}
          </span>
        )}
        {state.saveState === 'error' && <span className="sync sync-bad" role="alert">{state.saveError}</span>}
      </footer>
      <output className="toast">{toast}</output>

      {importOpen && <ImportStopsDialog current={data} onClose={() => setImportOpen(false)} onImport={doImport} />}
      {confirm?.kind === 'clear' && (
        <ConfirmDialog
          title="Clear workspace"
          confirmLabel="Clear workspace"
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            focusAfterRemoval.current = 'empty';
            removeWorkspace().then(() => showToast('Workspace cleared.'), (error: unknown) => {
              focusAfterRemoval.current = null;
              setActionError(error instanceof Error ? error.message : 'The workspace could not be cleared.');
            });
          }}
        >
          <p>
            {data && data.stops.length > 0
              ? `This deletes the ${pluralize(plan?.stopCount ?? 0, 'stop')} and ${pluralize(data.vehicles.length, 'vehicle')} saved in this browser. It cannot be undone. Export the plan as CSV first if you want a copy.`
              : 'This deletes the saved workspace in this browser, including data that cannot be read. It cannot be undone.'}
          </p>
        </ConfirmDialog>
      )}
      {removeTarget && (
        <ConfirmDialog
          title={`Remove ${removeTarget.name}`}
          confirmLabel="Remove vehicle"
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            setSelectedId(null);
            focusAfterRemoval.current = 'vehicles';
            edit((current) => removeVehicle(current, removeTarget.id), `Removed ${removeTarget.name}.`);
          }}
        >
          <p>
            {removeTargetStops > 0
              ? `${pluralize(removeTargetStops, 'stop')} will have no vehicle, and their order on ${removeTarget.name} is lost.`
              : `${removeTarget.name} has no stops.`}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
};
