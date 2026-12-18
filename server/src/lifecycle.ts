import type { Logger } from 'pino';

export interface ShutdownDeps {
  server: {
    close(callback: (error?: Error) => void): unknown;
    closeIdleConnections(): void;
    closeAllConnections(): void;
  };
  /** Makes /readyz answer 503 so a load balancer stops sending traffic. */
  markNotReady(): void;
  closeDatabase(): void;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** How long to wait for open requests before closing them and exiting with a failure. */
  timeoutMs: number;
  exit(code: number): void;
}

/**
 * Builds the handler for SIGTERM and SIGINT. It stops being ready first, stops
 * accepting connections, closes idle keep-alive ones, waits for running
 * requests, then closes the database. If that takes longer than `timeoutMs` it
 * closes whatever is left and exits with code 1. A second signal does nothing.
 */
export function createShutdown(deps: ShutdownDeps): (signal: string) => Promise<void> {
  let started = false;
  return async (signal) => {
    if (started) {
      deps.logger.warn({ signal }, 'shutdown already in progress');
      return;
    }
    started = true;
    deps.logger.info({ signal, event: 'shutdown_started' }, 'shutting down');
    deps.markNotReady();

    const timer = setTimeout(() => {
      deps.logger.error({ timeoutMs: deps.timeoutMs, event: 'shutdown_forced' }, 'open requests did not finish in time, closing them');
      deps.server.closeAllConnections();
      deps.exit(1);
    }, deps.timeoutMs);
    timer.unref();

    const closed = new Promise<Error | undefined>((resolve) => {
      deps.server.close((error) => resolve(error));
    });
    deps.server.closeIdleConnections();
    const error = await closed;

    try {
      deps.closeDatabase();
    } catch (closeError) {
      deps.logger.error({ err: closeError }, 'the database did not close cleanly');
      clearTimeout(timer);
      deps.exit(1);
      return;
    }
    clearTimeout(timer);
    if (error) {
      deps.logger.error({ err: error }, 'the server did not close cleanly');
      deps.exit(1);
      return;
    }
    deps.logger.info({ event: 'shutdown_complete' }, 'shutdown complete');
    deps.exit(0);
  };
}
