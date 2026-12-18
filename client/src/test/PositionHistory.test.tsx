import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TelemetryHistoryPage, Vehicle } from '../../../shared/types';
import { PositionHistory } from '../components/PositionHistory';
import { axe } from './axe';

const mode = vi.hoisted(() => ({ demo: false }));
vi.mock('../services', async () => {
  const { httpApi } = await import('../services/api');
  return { get api() { return mode.demo ? {} : httpApi; } };
});
const vehicle = { id: 'vehicle/a', plate_number: 'TLN-801' } as Vehicle;
const page = (id: string, next_cursor: string | null = null): TelemetryHistoryPage => ({
  items: [{ id, vehicle_id: vehicle.id, lat: 59.43, lng: 24.75, speed_kmh: 32,
    battery_percent: 75, heading_deg: 90, created_at: '2026-10-15T10:30:00Z' }], next_cursor,
});
const response = (data: TelemetryHistoryPage) => ({ ok: true, json: async () => ({ success: true, data }) });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mode.demo = false;
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows loading, formats reports, and encodes the vehicle ID', async () => {
  fetchMock.mockResolvedValue(response(page('first')));
  render(<PositionHistory vehicle={vehicle} />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading');
  expect(screen.getByRole('button', { name: 'Refresh history' })).toBeDisabled();
  expect(await screen.findByText('59.43000, 24.75000')).toBeInTheDocument();
  expect(screen.getByText('32 km/h · Battery 75% · Heading 90°')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith('/api/vehicles/vehicle%2Fa/pings?limit=20');
  expect(screen.queryByRole('button', { name: 'Older reports' })).not.toBeInTheDocument();
});

it('replaces the page with older reports and refreshes from the beginning', async () => {
  fetchMock.mockResolvedValueOnce(response(page('first', 'cursor/+')))
    .mockResolvedValueOnce(response({ ...page('older'), items: [{ ...page('older').items[0], speed_kmh: 12 }] }))
    .mockResolvedValueOnce(response(page('new')));
  render(<PositionHistory vehicle={vehicle} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Older reports' }));
  expect(await screen.findByText(/12 km\/h/)).toBeInTheDocument();
  expect(screen.queryByText(/32 km\/h/)).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/vehicles/vehicle%2Fa/pings?limit=20&before=cursor%2F%2B');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh history' }));
  await screen.findByText(/32 km\/h/);
  expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/vehicles/vehicle%2Fa/pings?limit=20');
});

it('preserves reports on paging failure and retries the failed cursor', async () => {
  fetchMock.mockResolvedValueOnce(response(page('first', 'cursor')))
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'database internals' }) })
    .mockResolvedValueOnce(response({ items: [], next_cursor: null }));
  render(<PositionHistory vehicle={vehicle} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Older reports' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
  expect(screen.getByText(/32 km\/h/)).toBeInTheDocument();
  expect(screen.queryByText(/database internals/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry history' }));
  await screen.findByText('No position reports yet.');
  expect(fetchMock.mock.calls[2][0]).toBe(fetchMock.mock.calls[1][0]);
});

it('recovers from an initial network failure', async () => {
  fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response(page('first')));
  render(<PositionHistory vehicle={vehicle} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry history' }));
  await screen.findByText(/32 km\/h/);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('ignores a late response after selecting a different vehicle', async () => {
  let resolve!: (value: ReturnType<typeof response>) => void;
  fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }))
    .mockResolvedValueOnce(response({ items: [], next_cursor: null }));
  const view = render(<PositionHistory vehicle={vehicle} />);
  view.rerender(<PositionHistory vehicle={{ ...vehicle, id: 'second', plate_number: 'TLN-802' }} />);
  await screen.findByText('No position reports yet.');
  await act(async () => { resolve(response(page('stale'))); });
  expect(screen.queryByText(/32 km\/h/)).not.toBeInTheDocument();
  expect(screen.getByRole('heading')).toHaveTextContent('TLN-802');
});

it('clears old reports immediately on vehicle change', async () => {
  fetchMock.mockResolvedValueOnce(response(page('first'))).mockReturnValueOnce(new Promise(() => {}));
  const view = render(<PositionHistory vehicle={vehicle} />);
  await screen.findByText(/32 km\/h/);
  view.rerender(<PositionHistory vehicle={{ ...vehicle, id: 'second' }} />);
  expect(screen.queryByText(/32 km\/h/)).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toBeInTheDocument();
});

it('explains empty selection and demo limitations without network requests', () => {
  const view = render(<PositionHistory vehicle={null} />);
  expect(screen.getByText('Select a vehicle to view its reports.')).toBeInTheDocument();
  mode.demo = true;
  view.rerender(<PositionHistory vehicle={vehicle} />);
  expect(screen.getByText(/This demo does not store reports/)).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('disables paging controls while a page is loading', async () => {
  fetchMock.mockResolvedValueOnce(response(page('first', 'cursor'))).mockReturnValue(new Promise(() => {}));
  render(<PositionHistory vehicle={vehicle} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Older reports' }));
  fireEvent.click(screen.getByRole('button', { name: 'Older reports' }));
  expect(screen.getByRole('button', { name: 'Older reports' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Refresh history' })).toBeDisabled();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
});

it('has no automated accessibility violations with reports and a paging error', async () => {
  fetchMock.mockResolvedValueOnce(response(page('first', 'cursor'))).mockRejectedValueOnce(new Error('offline'));
  const { container } = render(<PositionHistory vehicle={vehicle} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Older reports' }));
  await screen.findByRole('alert');
  expect(await axe(container)).toHaveNoViolations();
});
