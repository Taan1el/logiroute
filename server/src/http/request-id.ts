import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const VALID_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Uses the caller's X-Request-Id when it is short and plain, otherwise makes one, and echoes it back. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get('x-request-id');
  const id = incoming && VALID_ID.test(incoming) ? incoming : crypto.randomUUID();
  (req as Request & { id?: string }).id = id;
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}
