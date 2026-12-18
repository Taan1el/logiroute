import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { sendProblem } from './problem.js';

/** A strong validator: it changes whenever any field of the JSON representation changes. */
export function strongEtag(resource: unknown): string {
  return `"${crypto.createHash('sha256').update(JSON.stringify(resource)).digest('base64url').slice(0, 27)}"`;
}

/** Sends one resource with its ETag, so a client can send it back as If-Match. */
export function sendResource(res: Response, status: number, resource: unknown): void {
  res.setHeader('ETag', strongEtag(resource));
  res.status(status).json({ success: true, data: resource });
}

/**
 * Answers 412 and returns false when the request has an If-Match header that
 * does not match the stored resource. Without the header nothing is checked,
 * so existing clients keep working. `current` is null for a missing resource,
 * which the route reports as 404 on its own.
 */
export function ifMatchHolds(req: Request, res: Response, current: unknown): boolean {
  const header = req.get('if-match');
  if (header === undefined || current === null || current === undefined) return true;
  const wanted = header.split(',').map((tag) => tag.trim());
  if (wanted.includes('*') || wanted.includes(strongEtag(current))) return true;
  sendProblem(res, 412, 'This record changed after you loaded it. Reload it and make the change again.');
  return false;
}
