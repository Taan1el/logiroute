import { useCallback, useEffect, useRef, useState } from 'react';
import type { TelemetryHistoryPage, Vehicle } from '../../../shared/types';
import { api } from '../services';

export function PositionHistory({ vehicle }: { vehicle: Vehicle | null }) {
  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">Position history{vehicle ? ` for ${vehicle.plate_number}` : ''}</h2>
      {!api.getVehiclePings ? <p>Position history is available when connected to the server. This demo does not store reports.</p>
        : vehicle ? <HistoryPages key={vehicle.id} vehicleId={vehicle.id} />
          : <p>Select a vehicle to view its reports.</p>}
    </section>
  );
}

function HistoryPages({ vehicleId }: { vehicleId: string }) {
  const [page, setPage] = useState<TelemetryHistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const busy = useRef(false);
  const retryCursor = useRef<string | undefined>(undefined);

  const load = useCallback(async (before?: string) => {
    if (busy.current) return;
    busy.current = true;
    const request = ++generation.current;
    retryCursor.current = before;
    setLoading(true);
    setError(false);
    try {
      const result = await api.getVehiclePings?.(vehicleId, before);
      if (result && request === generation.current) setPage(result);
    } catch {
      if (request === generation.current) setError(true);
    } finally {
      if (request === generation.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, [vehicleId]);

  useEffect(() => {
    void load();
    return () => { generation.current++; busy.current = false; };
  }, [load]);

  return (
    <div>
      <p>Newest first. Refresh to see newly received reports.</p>
      {loading && <p role="status">Loading position history…</p>}
      {error && <p role="alert">Could not load position history.{page ? ' Previous reports remain visible.' : ' Retry to load reports.'}</p>}
      {page && page.items.length === 0 && <p>No position reports yet.</p>}
      {page && page.items.length > 0 && (
        <ol className="history-list" aria-label="Position reports" aria-busy={loading}>
          {page.items.map((ping) => (
            <li key={ping.id}>
              <time dateTime={ping.created_at}>{new Date(ping.created_at).toLocaleString()}</time>
              <span>{ping.lat.toFixed(5)}, {ping.lng.toFixed(5)}</span>
              <span>{ping.speed_kmh} km/h · Battery {ping.battery_percent}% · Heading {ping.heading_deg}°</span>
            </li>
          ))}
        </ol>
      )}
      <div className="history-actions">
        <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => void load()}>Refresh history</button>
        {error && <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => void load(retryCursor.current)}>Retry history</button>}
        {page?.next_cursor && <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => void load(page.next_cursor!)}>Older reports</button>}
      </div>
    </div>
  );
}
