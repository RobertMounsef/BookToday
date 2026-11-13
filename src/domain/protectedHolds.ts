// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import {
  HOLD_TTL_MS,
  holdRecord,
  prepareHold,
  type Hold,
  type HoldRequest,
  type NaiveHoldRepository,
} from './naiveHolds';
import { hashRequestBody } from './requestHash';

export const HOLD_ENDPOINT = 'POST /v1/holds';

export type IdempotencyClaim = {
  key: string;
  endpoint: string;
  subject: string;
  requestHash: string;
};

export type HoldLockResult =
  | { kind: 'held' }
  | { kind: 'unavailable' }
  | { kind: 'replay'; body: unknown }
  | { kind: 'reuse' };

export type HoldDecision = {
  hold: Hold;
  replayed: boolean;
};

export interface ProtectedHoldRepository extends NaiveHoldRepository {
  holdWithLock(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
    now: Date;
    idempotency?: IdempotencyClaim;
  }): Promise<HoldLockResult>;
}

export function isExclusionViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23P01'
  );
}

export function claimFor(
  actor: Actor,
  request: HoldRequest,
  idempotencyKey: string,
): IdempotencyClaim {
  return {
    key: idempotencyKey,
    endpoint: HOLD_ENDPOINT,
    subject: actor.id,
    requestHash: hashRequestBody({
      practitionerId: request.practitionerId,
      serviceId: request.serviceId,
      startsAt: request.startsAt.toISOString(),
    }),
  };
}

export function holdFromStored(body: unknown): Hold {
  if (typeof body !== 'object' || body === null) {
    throw new DomainError('internal_error', 'Stored hold could not be read.');
  }
  const record = body as Record<string, unknown>;
  return {
    id: String(record.id),
    practitionerId: String(record.practitionerId),
    serviceId: String(record.serviceId),
    startsAt: new Date(String(record.startsAt)),
    endsAt: new Date(String(record.endsAt)),
    holdExpiresAt: new Date(String(record.holdExpiresAt)),
    state: 'held',
  };
}

export async function createProtectedHold(
  repo: ProtectedHoldRepository,
  actor: Actor,
  request: HoldRequest,
  now: Date,
  idempotencyKey?: string,
): Promise<HoldDecision> {
  const slot = await prepareHold(repo, request, now, {
    skipAvailability: true,
  });
  const holdExpiresAt = new Date(now.getTime() + HOLD_TTL_MS);
  try {
    const result = await repo.holdWithLock({
      slotId: slot.id,
      serviceId: request.serviceId,
      userId: actor.id,
      holdExpiresAt,
      now,
      idempotency:
        idempotencyKey && idempotencyKey.length > 0
          ? claimFor(actor, request, idempotencyKey)
          : undefined,
    });
    if (result.kind === 'replay') {
      return { hold: holdFromStored(result.body), replayed: true };
    }
    if (result.kind === 'reuse') {
      throw new DomainError(
        'idempotency_key_reuse',
        'This Idempotency-Key was already used with a different body.',
      );
    }
    if (result.kind !== 'held') {
      throw new DomainError(
        'slot_unavailable',
        'That time is no longer available.',
      );
    }
  } catch (error) {
    if (error instanceof DomainError) {
      throw error;
    }
    if (isExclusionViolation(error)) {
      throw new DomainError(
        'slot_unavailable',
        'That time is no longer available.',
      );
    }
    throw error;
  }
  return {
    hold: holdRecord(slot, request, holdExpiresAt),
    replayed: false,
  };
}
