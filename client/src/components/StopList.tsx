import React, { useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, TriangleAlert } from 'lucide-react';
import { describeWindow, windowNote } from '../../../shared/planner';
import { formatClock } from '../../../shared/stops';
import type { PlanVehicle } from '../../../shared/planner';
import type { PlanView, RoutePlan } from '../../../shared/workspace';
import { formatKm } from '../utils/format';

interface StopListProps {
  plan: PlanView;
  route: RoutePlan;
  vehicles: PlanVehicle[];
  returnToDepot: boolean;
  startMinutes: number;
  onMove: (stopId: string, direction: -1 | 1) => void;
  /** vehicleId null means no vehicle. */
  onMoveToVehicle: (stopId: string, vehicleId: string | null) => void;
  /** Drop the dragged stop before another stop of this route, or at the end when beforeId is null. */
  onDropStop: (stopId: string, beforeId: string | null) => void;
  draggingId: string | null;
  onDragging: (stopId: string | null) => void;
}

/** The visiting order of one vehicle, with every way to change it: buttons for keyboards, drag for pointers, and a vehicle picker. */
export const StopList: React.FC<StopListProps> = ({ plan, route, vehicles, returnToDepot, startMinutes, onMove, onMoveToVehicle, onDropStop, draggingId, onDragging }) => {
  const { schedule, vehicle } = route;
  const [overId, setOverId] = useState<string | null>(null);
  const [target, setTarget] = useState<Record<string, string>>({});
  const others = vehicles.filter((candidate) => candidate.id !== vehicle.id);

  const dropOn = (event: React.DragEvent, beforeId: string | null) => {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain') || draggingId;
    setOverId(null);
    onDragging(null);
    if (id) onDropStop(id, beforeId);
  };
  const allowDrop = (event: React.DragEvent, id: string | null) => {
    if (!draggingId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setOverId(id ?? 'end');
  };

  return (
    <ol className="timeline stop-list">
      <li className="timeline-item timeline-start">
        <span className="timeline-mark" aria-hidden="true" />
        <div>
          <strong>{`Depot: ${plan.depot?.name ?? ''}`}</strong>
          <span className="meta mono">{`leaves ${formatClock(startMinutes)}`}</span>
        </div>
      </li>
      {schedule.stops.map((entry, index) => {
        const { stop } = entry;
        const note = windowNote(entry);
        const windowText = describeWindow(stop);
        const choice = target[stop.id] ?? '';
        return (
          <li
            key={stop.id}
            className={`timeline-item stop-item${draggingId === stop.id ? ' is-dragging' : ''}${overId === stop.id ? ' is-over' : ''}`}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('text/plain', stop.id);
              event.dataTransfer.effectAllowed = 'move';
              onDragging(stop.id);
            }}
            onDragEnd={() => {
              onDragging(null);
              setOverId(null);
            }}
            onDragOver={(event) => allowDrop(event, stop.id)}
            onDrop={(event) => dropOn(event, stop.id)}
          >
            <span className="timeline-mark mono" aria-hidden="true">
              {entry.sequence}
            </span>
            <div>
              <strong>
                <span className="sr-only">{`Stop ${entry.sequence}: `}</span>
                {stop.name}
              </strong>
              <span className="meta mono">{`${formatClock(entry.arrival)} to ${formatClock(entry.departure)} / +${formatKm(entry.legKm)} / ${entry.serviceMinutes} min at stop`}</span>
              {stop.address && <span className="meta">{stop.address}</span>}
              {windowText && <span className="meta">{`Window ${windowText}`}</span>}
              {stop.notes && <span className="meta">{stop.notes}</span>}
              {note && (
                <span className={`window-note window-${note.kind}`}>
                  {note.kind === 'late' && <TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true" />}
                  {`${note.kind === 'late' ? 'Late: ' : 'Waits: '}${note.text}`}
                </span>
              )}
              <div className="stop-tools">
                <span className="grip" aria-hidden="true" title="Drag to reorder">
                  <GripVertical size={16} strokeWidth={1.75} />
                </span>
                <button type="button" className="btn btn-secondary btn-icon" data-move={`up:${stop.id}`} aria-label={`Move ${stop.name} up`} disabled={index === 0} onClick={() => onMove(stop.id, -1)}>
                  <ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-secondary btn-icon" data-move={`down:${stop.id}`} aria-label={`Move ${stop.name} down`} disabled={index === schedule.stops.length - 1} onClick={() => onMove(stop.id, 1)}>
                  <ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <label className="stop-move">
                  <span className="sr-only">{`Move ${stop.name} to another vehicle`}</span>
                  <select value={choice} onChange={(event) => setTarget({ ...target, [stop.id]: event.target.value })}>
                    <option value="">Move to...</option>
                    {others.map((other) => (
                      <option key={other.id} value={other.id}>
                        {other.name}
                      </option>
                    ))}
                    <option value="none">No vehicle</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-quiet"
                  aria-label={`Move ${stop.name} to the chosen vehicle`}
                  disabled={choice === ''}
                  onClick={() => {
                    onMoveToVehicle(stop.id, choice === 'none' ? null : choice);
                    setTarget({ ...target, [stop.id]: '' });
                  }}
                >
                  Move
                </button>
              </div>
            </div>
          </li>
        );
      })}
      {draggingId && (
        <li className={`timeline-item drop-end${overId === 'end' ? ' is-over' : ''}`} onDragOver={(event) => allowDrop(event, null)} onDrop={(event) => dropOn(event, null)}>
          <span className="timeline-mark" aria-hidden="true" />
          <div>
            <span className="meta">Drop here to put the stop last</span>
          </div>
        </li>
      )}
      {returnToDepot && schedule.stops.length > 0 && (
        <li className="timeline-item timeline-start">
          <span className="timeline-mark" aria-hidden="true" />
          <div>
            <strong>Back at the depot</strong>
            <span className="meta mono">{`${formatClock(schedule.finish)} / +${formatKm(schedule.returnKm)}`}</span>
          </div>
        </li>
      )}
    </ol>
  );
};
