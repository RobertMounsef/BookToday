// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

export const PROBLEM_CODES = [
  'invalid_request',
  'unauthorized',
  'not_found',
  'slot_unavailable',
  'stale_appointment',
  'outside_working_hours',
  'service_not_offered_by_practitioner',
  'start_not_on_boundary',
  'idempotency_key_reuse',
  'rate_limited',
  'service_unavailable',
  'internal_error',
] as const;

export type ProblemCode = (typeof PROBLEM_CODES)[number];

export function isProblemCode(value: unknown): value is ProblemCode {
  return (
    typeof value === 'string' && PROBLEM_CODES.includes(value as ProblemCode)
  );
}

// The stable code is the domain result. The interface layer chooses the HTTP status.
export class DomainError extends Error {
  readonly code: ProblemCode;

  constructor(code: ProblemCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}
