import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { createShutdown, type ShutdownDeps } from '../src/lifecycle.js';

let context: AppContext;
beforeEach(() => { context = createApp(':memory:', true); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); try { context.db.close(); } catch { /* closed by the test */ } });
const api = () => request(context.app);

describe('health endpoints', () => {
  it('answers /livez without touching the database', async () => {
    const prepare = vi.spyOn(context.db, 'prepare').mockImplementation(() => { throw new Error('database is down'); });
    const res = await api().get('/livez');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'alive' });
    expect(prepare).not.toHaveBeenCalled();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers /readyz after checking the database', async () => {
    const res = await api().get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready' });
  });

  it('answers /readyz with 503 when the database cannot be read', async () => {
    vi.spyOn(context.db, 'prepare').mockImplementation(() => { throw new Error('SQLITE_IOERR: C:\\private\\fleet.db'); });
    const res = await api().get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'database_unavailable' });
    expect((await api().get('/livez')).status).toBe(200);
  });

  it('answers /readyz with 503 once shutdown has started, and /livez keeps answering', async () => {
    context.state.shuttingDown = true;
    const ready = await api().get('/readyz');
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: 'shutting_down' });
    expect((await api().get('/livez')).status).toBe(200);
  });

  it('asks clients to close their connection once shutdown has started', async () => {
    context.state.shuttingDown = true;
    expect((await api().get('/api/vehicles')).headers.connection).toBe('close');
  });

  it('keeps the older /api/health route', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
  });

  it('does not rate limit the health checks', async () => {
    const limited = createApp(':memory:', true, { config: { rateLimitMax: 1, writeLimitMax: 1 } });
    for (let i = 0; i < 5; i += 1) {
      expect((await request(limited.app).get('/livez')).status).toBe(200);
      expect((await request(limited.app).get('/readyz')).status).toBe(200);
    }
    limited.db.close();
  });
});

describe('shutdown handler', () => {
  function fakes() {
    const calls: string[] = [];
    let finishClose: ((error?: Error) => void) | undefined;
    const deps: ShutdownDeps = {
      server: {
        close: (callback) => { calls.push('server.close'); finishClose = callback; },
        closeIdleConnections: () => { calls.push('closeIdleConnections'); },
        closeAllConnections: () => { calls.push('closeAllConnections'); },
      },
      markNotReady: () => { calls.push('markNotReady'); },
      closeDatabase: () => { calls.push('closeDatabase'); },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      timeoutMs: 10_000,
      exit: (code) => { calls.push(`exit ${code}`); },
    };
    return { calls, deps, finishClose: (error?: Error) => finishClose?.(error) };
  }

  it('stops being ready, closes the server and idle connections, then the database, then exits 0', async () => {
    const { calls, deps, finishClose } = fakes();
    const pending = createShutdown(deps)('SIGTERM');
    expect(calls).toEqual(['markNotReady', 'server.close', 'closeIdleConnections']);
    finishClose();
    await pending;
    expect(calls).toEqual(['markNotReady', 'server.close', 'closeIdleConnections', 'closeDatabase', 'exit 0']);
  });

  it('closes the database only after running requests have finished', async () => {
    const { calls, deps, finishClose } = fakes();
    const pending = createShutdown(deps)('SIGINT');
    await Promise.resolve();
    expect(calls).not.toContain('closeDatabase');
    finishClose();
    await pending;
    expect(calls.indexOf('closeDatabase')).toBeGreaterThan(calls.indexOf('server.close'));
  });

  it('closes what is left and exits 1 when requests do not finish in time', async () => {
    vi.useFakeTimers();
    const { calls, deps } = fakes();
    void createShutdown(deps)('SIGTERM');
    await vi.advanceTimersByTimeAsync(9_999);
    expect(calls).not.toContain('exit 1');
    await vi.advanceTimersByTimeAsync(2);
    expect(calls).toContain('closeAllConnections');
    expect(calls.at(-1)).toBe('exit 1');
    expect(deps.logger.error).toHaveBeenCalledWith(expect.objectContaining({ event: 'shutdown_forced' }), expect.any(String));
  });

  it('ignores a second signal while one shutdown is running', async () => {
    const { calls, deps, finishClose } = fakes();
    const shutdown = createShutdown(deps);
    const first = shutdown('SIGTERM');
    await shutdown('SIGINT');
    expect(calls.filter((call) => call === 'server.close')).toHaveLength(1);
    expect(deps.logger.warn).toHaveBeenCalled();
    finishClose();
    await first;
    expect(calls.filter((call) => call.startsWith('exit'))).toEqual(['exit 0']);
  });

  it('exits 1 when the database will not close or the server reports an error', async () => {
    const a = fakes();
    a.deps.closeDatabase = () => { throw new Error('locked'); };
    const first = createShutdown(a.deps)('SIGTERM');
    a.finishClose();
    await first;
    expect(a.calls.at(-1)).toBe('exit 1');

    const b = fakes();
    const second = createShutdown(b.deps)('SIGTERM');
    b.finishClose(new Error('not running'));
    await second;
    expect(b.calls).toContain('closeDatabase');
    expect(b.calls.at(-1)).toBe('exit 1');
  });

  it('shuts a real server down promptly even with an idle keep-alive connection open', async () => {
    const server = context.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    const agent = new http.Agent({ keepAlive: true });
    await new Promise<void>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/livez', agent }, (res) => { res.resume(); res.on('end', resolve); }).on('error', reject);
    });
    const exit = vi.fn();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const started = Date.now();
    await createShutdown({
      server,
      markNotReady: () => { context.state.shuttingDown = true; },
      closeDatabase: () => context.db.close(),
      logger,
      timeoutMs: 5_000,
      exit,
    })('SIGTERM');
    agent.destroy();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(exit).toHaveBeenCalledWith(0);
    expect(server.listening).toBe(false);
    expect(() => context.db.prepare('SELECT 1')).toThrow();
  });
});
