import React from 'react';
import { describeWindow, windowNote } from '../../../shared/planner';
import { formatClock } from '../../../shared/stops';
import type { PlanView } from '../../../shared/workspace';
import { formatKm } from '../utils/format';

interface PlanTableProps {
  plan: PlanView;
}

/** The plan as a table: the text alternative to the map and a denser view of every vehicle. */
export const PlanTable: React.FC<PlanTableProps> = ({ plan }) => {
  const rows = plan.routes.flatMap(({ vehicle, schedule }) => schedule.stops.map((entry) => ({ vehicle, entry })));
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Planned stops for every vehicle">
      {rows.length === 0 ? (
        <p className="empty">No vehicle has a stop yet, so there is no route to list.</p>
      ) : (
        <table className="route-table plan-table">
          <thead>
            <tr>
              <th scope="col">Vehicle</th>
              <th scope="col">Stop</th>
              <th scope="col">Name</th>
              <th scope="col">Window</th>
              <th scope="col">Arrive</th>
              <th scope="col">Leave</th>
              <th scope="col">Leg</th>
              <th scope="col">Note</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ vehicle, entry }) => {
              const note = windowNote(entry);
              return (
                <tr key={entry.stop.id}>
                  <td>{vehicle.name}</td>
                  <td className="mono">{entry.sequence}</td>
                  <td>
                    {entry.stop.name}
                    {entry.stop.address && <span className="meta">{entry.stop.address}</span>}
                  </td>
                  <td className="mono">{describeWindow(entry.stop) || 'none'}</td>
                  <td className="mono">{formatClock(entry.arrival)}</td>
                  <td className="mono">{formatClock(entry.departure)}</td>
                  <td className="mono">{formatKm(entry.legKm)}</td>
                  <td>{note ? <span className={note.kind === 'late' ? 'window-late' : 'window-wait'}>{note.kind === 'late' ? 'Late: ' : 'Waits: '}{note.text}</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <h3 className="table-heading">Without a vehicle</h3>
      {plan.unassigned.length === 0 ? (
        <p className="empty">Every stop is on a vehicle.</p>
      ) : (
        <ul className="rows">
          {plan.unassigned.map((stop) => (
            <li key={stop.id} className="pending-row">
              <span>{stop.name}</span>
              <span>{stop.address ?? ''}</span>
              <span className="mono">{`${stop.lat.toFixed(4)}, ${stop.lng.toFixed(4)}`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
