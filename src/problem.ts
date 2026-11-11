import type { ErrorRequestHandler, Response } from 'express';

// Replaced when correlation-id logging exists. Kept stable so clients can rely on the field.
export const CORRELATION_ID_PLACEHOLDER = 'pending';

const PROBLEM_CODES = [
  'invalid_request',
  'unauthorized',
  'not_found',
  'slot_unavailable',
  'stale_appointment',
  'outside_working_hours',
  'service_not_offered_by_practitioner',
  'start_not_on_boundary',
  'idempotency_key_reuse',
  'internal_error',
] as const;

export type ProblemCode = (typeof PROBLEM_CODES)[number];

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  500: 'Internal Server Error',
};

export function sendProblem(
  res: Response,
  status: number,
  code: ProblemCode,
  detail: string,
): void {
  res
    .status(status)
    .type('application/problem+json')
    .json({
      type: 'about:blank',
      title: TITLES[status] ?? 'Error',
      status,
      detail,
      code,
      correlationId: CORRELATION_ID_PLACEHOLDER,
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isProblemCode(value: unknown): value is ProblemCode {
  return (
    typeof value === 'string' && PROBLEM_CODES.includes(value as ProblemCode)
  );
}

function statusOf(err: unknown): number {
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
    default:
      // 405, 413, and 415 are still the caller's request. internal_error is only for 5xx.
      return 'invalid_request';
  }
}

function detailOf(err: unknown, status: number): string {
  // 500 responses stay generic so SQL text, file paths, and stack traces never leave the process.
  if (status >= 500) {
    return 'Internal server error';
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
