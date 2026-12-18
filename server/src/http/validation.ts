import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { sendProblem } from './problem.js';

const ID_PATTERN = /^[\w.:-]{1,64}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** What one body field may look like. The rules in shared/rules.ts still decide whether the value makes sense. */
export interface FieldRule {
  /** Longest string accepted. */
  maxLength?: number;
  /** Extra shape check for fields the shared rules do not cover. */
  kind?: 'boolean' | 'color';
}

/** Route parameters named id are ids this server made: short and made of plain characters. */
export function checkIdParam(req: Request, res: Response, next: NextFunction, value: string): void {
  if (!ID_PATTERN.test(value)) {
    sendProblem(res, 400, 'The id in the address must be 1 to 64 letters, digits, dots, underscores, colons or dashes.');
    return;
  }
  next();
}

/** Rejects query parameters that are not listed, and any that are repeated or nested. */
export function allowQuery(...names: string[]): RequestHandler {
  return (req, res, next) => {
    for (const [key, value] of Object.entries(req.query)) {
      if (!names.includes(key)) {
        const allowed = names.length > 0 ? ` Allowed: ${names.join(', ')}.` : ' This route takes no query parameters.';
        sendProblem(res, 400, `Unknown query parameter: ${key.slice(0, 40)}.${allowed}`);
        return;
      }
      if (typeof value !== 'string') {
        sendProblem(res, 400, `${key} must be given once, as plain text.`);
        return;
      }
    }
    next();
  };
}

/**
 * Takes a JSON object with only the listed fields. Unknown fields are
 * rejected rather than dropped, strings are capped, and no field may hold an
 * array or object. A missing body counts as an empty object, so each route's
 * own "is required" message still applies.
 */
export function allowBody(fields: Record<string, FieldRule>): RequestHandler {
  const names = Object.keys(fields);
  return (req, res, next) => {
    const body: unknown = req.body ?? {};
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      sendProblem(res, 400, 'The request body must be a JSON object.');
      return;
    }
    for (const [key, value] of Object.entries(body)) {
      const rule = fields[key];
      if (!rule) {
        sendProblem(res, 400, `Unknown field: ${key.slice(0, 40)}. Allowed: ${names.join(', ')}.`);
        return;
      }
      if (typeof value === 'object' && value !== null) {
        sendProblem(res, 400, `${key} must be a single value, not an object or list.`);
        return;
      }
      if (typeof value === 'string' && rule.maxLength !== undefined && value.length > rule.maxLength) {
        sendProblem(res, 400, `${key} must be at most ${rule.maxLength} characters.`);
        return;
      }
      if (value !== undefined && rule.kind === 'boolean' && typeof value !== 'boolean') {
        sendProblem(res, 400, `${key} must be true or false.`);
        return;
      }
      if (value !== undefined && rule.kind === 'color' && (typeof value !== 'string' || !COLOR_PATTERN.test(value))) {
        sendProblem(res, 400, `${key} must be a color written as # and six hex digits, for example #38bdf8.`);
        return;
      }
    }
    next();
  };
}
