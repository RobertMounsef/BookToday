// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Response } from 'express';
import { DomainError, isProblemCode, type ProblemCode } from '../domain/errors';

export type { ProblemCode };

const STATUS_FOR_CODE: Record<ProblemCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  slot_unavailable: 409,
  stale_appointment: 409,
  outside_working_hours: 422,
  service_not_offered_by_practitioner: 422,
  start_not_on_boundary: 422,
  idempotency_key_reuse: 422,
  rate_limited: 429,
  service_unavailable: 503,
  internal_error: 500,
};

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export function sendProblem(
  res: Response,
  status: number,
  code: ProblemCode,
  detail: string,
): void {
  const correlationId =
    typeof res.locals.correlationId === 'string' &&
    res.locals.correlationId.length > 0
      ? res.locals.correlationId
      : randomUUID();
  res
    .status(status)
    .type('application/problem+json')
    .json({
      type: 'about:blank',
      title: TITLES[status] ?? 'Error',
      status,
      detail,
      code,
      correlationId,
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function statusOf(err: unknown): number {
  if (err instanceof DomainError) {
    return STATUS_FOR_CODE[err.code];
  }
  if (
    isRecord(err) &&
    typeof err.status === 'number' &&
    err.status >= 400 &&
    err.status <= 599
  ) {
    return err.status;
  }
  if (isRecord(err) && err.type === 'entity.parse.failed') {
    return 400;
  }
  return 500;
}

function codeFor(err: unknown, status: number): ProblemCode {
  if (err instanceof DomainError) {
    return err.code;
  }
  if (isRecord(err) && isProblemCode(err.code)) {
    return err.code;
  }
  if (status >= 500) {
    return 'internal_error';
  }
  switch (status) {
    case 401:
      return 'unauthorized';
    case 404:
      return 'not_found';
    case 429:
      return 'rate_limited';
    default:
      // 405, 413, and 415 are still the caller's request. internal_error is only for 5xx.
      return 'invalid_request';
  }
}

function detailOf(err: unknown, status: number): string {
  // 500 responses stay generic so SQL text, file paths, and stack traces never leave the process.
  // A domain code chooses the status. The message text is not parsed for SQL.
  if (status === 503) {
    return 'Service is not ready.';
  }
  if (status >= 500) {
    return 'Internal server error';
  }
  if (err instanceof DomainError) {
    return err.message;
  }

  if (isRecord(err) && Array.isArray(err.errors)) {
    const messages = err.errors
      .map((item) =>
        isRecord(item) && typeof item.message === 'string' ? item.message : '',
      )
      .filter((message) => message.length > 0 && !message.includes('\n'));
    if (messages.length > 0) {
      return messages.join('; ');
    }
  }

  if (status === 400) {
    return 'The request did not match the contract.';
  }

  return 'Request failed';
}

export const problemErrorHandler: ErrorRequestHandler = (
  err,
  _req,
  res,
  next,
) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const status = statusOf(err);
  sendProblem(res, status, codeFor(err, status), detailOf(err, status));
};
