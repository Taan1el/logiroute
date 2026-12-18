import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from './axe';

vi.mock('../local/files.js', () => ({ downloadFile: vi.fn() }));
vi.mock('../local/files', () => ({ downloadFile: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.doUnmock('../services');
});

/** Renders the whole page as the Pages build does: demo backend, workspace layer on. */
async function renderPagesApp() {
  const { createDemoBackend } = await import('../demo/demoBackend');
  const backend = createDemoBackend(() => new Date('2026-10-02T12:00:00Z'));
  const resetDemoData = vi.fn(() => backend.reset());
  vi.doMock('../services', () => ({ isDemoMode: true, api: backend, resetDemoData }));
  const { App } = await import('../App');
  const view = render(<App />);
  return { view, user: userEvent.setup(), resetDemoData, backend };
}

const CSV = 'name,lat,lng,vehicle\nDepot,59.4,24.7,\nA,59.41,24.71,Van 1\nB,59.42,24.72,Van 1';

async function importCsv(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(screen.getAllByRole('button', { name: 'Import stops' })[0]);
  const dialog = screen.getByRole('dialog', { name: 'Import stops' });
  const file = new File([text], 'mine.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
  await user.upload(within(dialog).getByLabelText('CSV file'), file);
  await user.click(await within(dialog).findByRole('button', { name: /^Import 2 stops$/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

describe('data source in the Pages build', () => {
  it('opens on the sample console with its pings and alerts and says what the tool is', async () => {
    await renderPagesApp();
    expect(await screen.findByRole('heading', { name: 'Send a position ping' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Alerts' })).toBeInTheDocument();
    expect(screen.getByText(/Position history is available when connected to the server/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sample data' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Sample vehicles and pings are simulated\. In your workspace, LogiRoute plans routes from your stop list; it does not track vehicles\./)).toBeInTheDocument();
    expect(screen.getByText('Demo: everything runs in your browser with sample data.')).toBeInTheDocument();
  });

  it('hides telemetry, pings and alerts in the workspace and keeps the saying that data stays in the browser', async () => {
    const { user } = await renderPagesApp();
    await screen.findByRole('heading', { name: 'Send a position ping' });
    await user.click(screen.getByRole('button', { name: 'Your workspace' }));
    expect(await screen.findByRole('heading', { name: 'Your workspace is empty' })).toBeInTheDocument();
    for (const gone of ['Send a position ping', 'Alerts', 'Deliveries', 'Position history']) expect(screen.queryByRole('heading', { name: new RegExp(gone) })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pause updates|Resume updates/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Battery avg|Refreshing every|alerts? in 24 h/)).not.toBeInTheDocument();
    expect(screen.getByText('Your stops stay in this browser. LogiRoute plans routes from your stop list; it does not track vehicles.')).toBeInTheDocument();
    expect(screen.queryByText('Demo: everything runs in your browser with sample data.')).not.toBeInTheDocument();
  });

  it('shows imported stops on a map fitted to them with no Tallinn decoration, and keeps them across a reload and a sample reset', async () => {
    const { user, resetDemoData } = await renderPagesApp();
    await screen.findByRole('heading', { name: 'Send a position ping' });
    await user.click(screen.getByRole('button', { name: 'Your workspace' }));
    await importCsv(user, CSV);
    const map = await screen.findByRole('img', { name: /Map of 2 stops fitted to their area/ });
    expect(map.textContent).not.toMatch(/Tallinn|Pärnu|Ülemiste/);
    expect(map.querySelector('.map-street')).toBeNull();
    expect(map.textContent).toMatch(/km|m$/);
    await user.click(screen.getByRole('button', { name: 'Sample data' }));
    expect(await screen.findByRole('heading', { name: 'Send a position ping' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset sample data' }));
    expect(resetDemoData).toHaveBeenCalled();
    cleanup();
    vi.resetModules();
    await renderPagesApp();
    await user.click(await screen.findByRole('button', { name: 'Your workspace' }));
    expect(await screen.findByRole('region', { name: 'Route for Van 1' })).toBeInTheDocument();
  });

  it('opens straight in the workspace when it was the last choice', async () => {
    const { user } = await renderPagesApp();
    await user.click(await screen.findByRole('button', { name: 'Your workspace' }));
    await screen.findByRole('heading', { name: 'Your workspace is empty' });
    cleanup();
    vi.resetModules();
    await renderPagesApp();
    expect(await screen.findByRole('heading', { name: 'Your workspace is empty' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Your workspace' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('has no accessibility violations in either mode', async () => {
    const { view, user } = await renderPagesApp();
    await screen.findByRole('heading', { name: 'Send a position ping' });
    expect(await axe(view.container)).toHaveNoViolations();
    await user.click(screen.getByRole('button', { name: 'Your workspace' }));
    await screen.findByRole('heading', { name: 'Your workspace is empty' });
    expect(await axe(view.container)).toHaveNoViolations();
    await importCsv(user, CSV);
    await screen.findByRole('region', { name: 'Route for Van 1' });
    expect(await axe(view.container)).toHaveNoViolations();
  });
});
