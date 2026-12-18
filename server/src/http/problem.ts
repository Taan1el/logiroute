import type { Response } from 'express';

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  404: 'Not Found',
  412: 'Precondition Failed',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export const PROBLEM_TYPE = 'application/problem+json';

export interface ProblemOptions {
  /** Value of the older `error` field. Defaults to the detail text. */
  error?: string;
  headers?: Record<string, string>;
}

/**
 * Sends an RFC 9457 problem document. `success` and `error` stay in the body
 * because existing clients read them.
 */
export function sendProblem(res: Response, status: number, detail: string, options: ProblemOptions = {}): void {
  const requestId: unknown = res.locals.requestId;
  const body: Record<string, unknown> = {
    type: 'about:blank',
    title: TITLES[status] ?? 'Error',
    status,
    detail,
    ...(typeof requestId === 'string' ? { instance: `urn:request:${requestId}` } : {}),
    success: false,
    error: options.error ?? detail,
  };
  for (const [name, value] of Object.entries(options.headers ?? {})) res.setHeader(name, value);
  res.locals.problem = { status, detail };
  res.status(status).type(PROBLEM_TYPE).send(JSON.stringify(body));
}
