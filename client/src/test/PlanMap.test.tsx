import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { DEFAULT_PLAN_SETTINGS } from '../../../shared/planner';
import { parseStopsCsv } from '../../../shared/stops';
import { buildPlan, emptyWorkspace, workspaceFromImport } from '../../../shared/workspace';
import { PLAN_MAP_HEIGHT, PLAN_MAP_WIDTH, PlanMap, describePlan } from '../components/PlanMap';
import { axe } from './axe';

afterEach(() => cleanup());

const plan = (csv: string, planRoutes = true) => buildPlan(workspaceFromImport(parseStopsCsv(csv, 'm.csv'), DEFAULT_PLAN_SETTINGS, planRoutes));

const SYDNEY = [
  'name,lat,lng,vehicle',
  'Depot,-33.8688,151.2093,',
  'Bondi,-33.8915,151.2767,Van 1',
  'Manly,-33.7969,151.2840,Van 1',
  'Parramatta,-33.8150,151.0011,Van 2',
  'Far,-34.4,150.9,',
].join('\n');

describe('fitted map', () => {
  it('draws stops far from Tallinn where they belong, inside the picture, with a scale bar', () => {
    const { container } = render(<PlanMap plan={plan(SYDNEY)} selectedVehicleId="v1" returnToDepot />);
    const circles = [...container.querySelectorAll('.map-stop circle, .map-pending')].map((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))]);
    expect(circles).toHaveLength(4);
    for (const [x, y] of circles) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(PLAN_MAP_WIDTH);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(PLAN_MAP_HEIGHT);
    }
    expect(new Set(circles.map(([x, y]) => `${x},${y}`)).size).toBe(4);
    expect(container.textContent).toMatch(/\d+ km$/);
    expect(container.textContent).not.toMatch(/Tallinn|Pärnu|Ülemiste|Bay|Lake/);
    expect(container.querySelector('.map-street')).toBeNull();
    expect(container.querySelector('.map-depot title')?.textContent).toBe('Depot: Depot');
  });

  it('names every vehicle in the text alternative, caps long lists and mentions stops without a vehicle', () => {
    const text = describePlan(plan(SYDNEY));
    expect(text).toContain('The depot is Depot.');
    expect(text).toMatch(/Van 1: 2 stops, \d+\.\d km\. 1 \w+, 2 \w+\./);
    expect(text).toContain('Van 2: 1 stop');
    expect(text).toContain('1 stop without a vehicle.');
    const many = ['name,lat,lng,vehicle', 'Depot,59.4,24.7,', ...Array.from({ length: 30 }, (_, i) => `S${i},59.${40 + i},24.7,V`)].join('\n');
    expect(describePlan(plan(many))).toContain(', and 18 more.');
    expect(describePlan(buildPlan(emptyWorkspace()))).toBe('No stops are loaded.');
  });

  it('labels each vehicle on the map only when there is more than one, and passes the accessibility check', async () => {
    const { container } = render(<PlanMap plan={plan(SYDNEY)} selectedVehicleId="v2" returnToDepot={false} />);
    expect([...container.querySelectorAll('.map-plate')].map((el) => el.textContent).sort()).toEqual(['Van 1', 'Van 2']);
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
    expect(container.querySelector('.map-route-selected')).not.toBeNull();
    expect(await axe(container)).toHaveNoViolations();
    cleanup();
    const single = render(<PlanMap plan={plan('name,lat,lng\nDepot,10,10\nA,10.01,10.01')} selectedVehicleId="v1" returnToDepot />);
    expect(single.container.querySelectorAll('.map-plate')).toHaveLength(0);
  });

  it('shows a single stop and identical stops without breaking', () => {
    const { container } = render(<PlanMap plan={plan('name,lat,lng\nDepot,59.4,24.7\nA,59.4,24.7')} selectedVehicleId="v1" returnToDepot />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.innerHTML).not.toContain('NaN');
    expect(container.innerHTML).not.toContain('Infinity');
  });
});
