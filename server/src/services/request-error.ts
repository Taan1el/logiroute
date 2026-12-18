import type { Response } from 'express';
import { sendProblem } from '../http/problem.js';

/** An expected rejection that is safe to explain to an API client. */
export class RequestError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 412 = 400) {
    super(message);
    this.name = 'RequestError';
  }
}

export function sendServiceError(res: Response, error: unknown): void {
  if (error instanceof RequestError) {
    sendProblem(res, error.status, error.message);
    return;
  }
  res.req.log?.error({ err: error }, 'request failed');
  sendProblem(res, 500, 'The server could not complete the request. Try again, and report it if it keeps happening.', { error: 'Internal Server Error' });
}
