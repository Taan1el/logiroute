import type { Response } from 'express';

/** An expected rejection that is safe to explain to an API client. */
export class RequestError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) {
    super(message);
    this.name = 'RequestError';
  }
}

export function sendServiceError(res: Response, error: unknown): void {
  if (error instanceof RequestError) {
    res.status(error.status).json({ success: false, error: error.message });
    return;
  }
  res.status(500).json({ success: false, error: 'Internal Server Error' });
}
