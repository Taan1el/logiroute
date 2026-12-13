import React from 'react';
import { fitProjection } from '../../../shared/projection';
import type { PlanView } from '../../../shared/workspace';
import { pluralize } from '../utils/format';

export const PLAN_MAP_WIDTH = 1000;
export const PLAN_MAP_HEIGHT = 770;
const PADDING = 80;
const DESCRIBED_STOPS = 12;

interface PlanMapProps {
  plan: PlanView;
  selectedVehicleId: string | null;
  returnToDepot: boolean;
}

/** Plain-language summary of every route, used as the map's text alternative. */
export function describePlan(plan: PlanView): string {
  const routes = plan.routes.filter((route) => route.schedule.stops.length > 0);
  const unassigned = plan.unassigned.length > 0 ? ` ${pluralize(plan.unassigned.length, 'stop')} without a vehicle.` : '';
  if (!plan.depot) return 'No stops are loaded.';
  if (routes.length === 0) return `The depot is ${plan.depot.name}. No vehicle has a stop yet.${unassigned}`;
  const text = routes.map(({ vehicle, schedule }) => {
    const order = schedule.stops.slice(0, DESCRIBED_STOPS).map((entry) => `${entry.sequence} ${entry.stop.name}`).join(', ');
    const more = schedule.stops.length > DESCRIBED_STOPS ? `, and ${schedule.stops.length - DESCRIBED_STOPS} more` : '';
    return `${vehicle.name}: ${pluralize(schedule.stops.length, 'stop')}, ${schedule.totalKm.toFixed(1)} km. ${order}${more}.`;
  });
  return `The depot is ${plan.depot.name}. ${text.join(' ')}${unassigned}`;
}

/**
 * The stops on a flat ground, fitted to whatever is loaded: no tiles, no
 * street data and nothing fetched. The scale bar is drawn from the same
 * scale as the stops.
 */
export const PlanMap: React.FC<PlanMapProps> = ({ plan, selectedVehicleId, returnToDepot }) => {
  const { depot } = plan;
  if (!depot) return null;
  const everyPoint = [depot, ...plan.routes.flatMap((route) => route.schedule.stops.map((entry) => entry.stop)), ...plan.unassigned];
  const fit = fitProjection(everyPoint, { width: PLAN_MAP_WIDTH, height: PLAN_MAP_HEIGHT, padding: PADDING });
  const home = fit.project(depot);
  const { scaleBar } = fit;
  const multiple = plan.routes.filter((route) => route.schedule.stops.length > 0).length > 1;

  return (
    <svg
      className="route-map"
      viewBox={`0 0 ${PLAN_MAP_WIDTH} ${PLAN_MAP_HEIGHT}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-labelledby="plan-map-title"
      aria-describedby="plan-map-desc"
    >
      <title id="plan-map-title">{`Map of ${pluralize(plan.stopCount, 'stop')} fitted to their area`}</title>
      <desc id="plan-map-desc">{describePlan(plan)}</desc>
      <rect x={-4000} y={-4000} width={2 * 4000 + PLAN_MAP_WIDTH} height={2 * 4000 + PLAN_MAP_HEIGHT} fill="var(--ground)" />

      {plan.unassigned.map((stop) => {
        const p = fit.project(stop);
        return (
          <g key={stop.id}>
            <circle cx={p.x} cy={p.y} r={6} className="map-pending" />
            <title>{`${stop.name}, no vehicle`}</title>
          </g>
        );
      })}

      {plan.routes.map(({ vehicle, schedule }, index) => {
        if (schedule.stops.length === 0) return null;
        const path = [depot, ...schedule.stops.map((entry) => entry.stop), ...(returnToDepot ? [depot] : [])].map((point) => fit.project(point));
        const selected = vehicle.id === selectedVehicleId;
        return (
          <polyline
            key={vehicle.id}
            points={path.map((p) => `${p.x},${p.y}`).join(' ')}
            className={`map-route route-style-${index % 3}${selected ? ' map-route-selected' : ''}`}
          />
        );
      })}

      {plan.routes.map(({ vehicle, schedule }) => {
        const selected = vehicle.id === selectedVehicleId;
        return schedule.stops.map((entry) => {
          const p = fit.project(entry.stop);
          return (
            <g key={entry.stop.id} className={selected ? 'map-stop map-stop-selected' : 'map-stop'}>
              <circle cx={p.x} cy={p.y} r={12} />
              <text x={p.x} y={p.y + 4} textAnchor="middle">
                {entry.sequence}
              </text>
              {multiple && entry.sequence === 1 && (
                <text x={p.x + 16} y={p.y - 14} className={selected ? 'map-plate map-plate-selected' : 'map-plate'}>
                  {vehicle.name}
                </text>
              )}
              <title>{`${vehicle.name} stop ${entry.sequence}: ${entry.stop.name}`}</title>
            </g>
          );
        });
      })}

      <g transform={`translate(${home.x} ${home.y})`} className="map-depot">
        <rect x={-11} y={-11} width={22} height={22} rx={3} />
        <text y={4} textAnchor="middle">
          D
        </text>
        <title>{`Depot: ${depot.name}`}</title>
      </g>

      <g transform={`translate(24 ${PLAN_MAP_HEIGHT - 28})`}>
        <line x1={0} y1={0} x2={scaleBar.length} y2={0} stroke="var(--ink)" strokeWidth={2} />
        <line x1={0} y1={-5} x2={0} y2={5} stroke="var(--ink)" strokeWidth={2} />
        <line x1={scaleBar.length} y1={-5} x2={scaleBar.length} y2={5} stroke="var(--ink)" strokeWidth={2} />
        <text x={scaleBar.length + 8} y={4} className="map-note">
          {scaleBar.label}
        </text>
      </g>
    </svg>
  );
};
