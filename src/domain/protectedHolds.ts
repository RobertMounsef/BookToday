// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import {
  HOLD_TTL_MS,
  holdRecord,
  isHoldable,
  prepareHold,
  type Hold,
  type HoldRequest,
  type HoldSlot,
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

export type StoredIdempotency = {
  requestHash: string;
  body: unknown;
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

export interface HoldWrite {
  slotId: string;
  serviceId: string;
  userId: string;
  holdExpiresAt: Date;
}

// The data layer opens the transaction. The domain decides holdability and replay.
export interface HoldSession {
  lockIdempotency(claim: IdempotencyClaim): Promise<void>;
  readIdempotency(claim: IdempotencyClaim): Promise<StoredIdempotency | null>;
  lockSlot(slotId: string): Promise<HoldSlot | null>;
  writeHold(input: HoldWrite): Promise<void>;
  saveIdempotency(
    claim: IdempotencyClaim,
    body: unknown,
  ): Promise<StoredIdempotency | null>;
}

export interface ProtectedHoldRepository extends NaiveHoldRepository {
  transaction<T>(run: (session: HoldSession) => Promise<T>): Promise<T>;
}

export function isExclusionViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23P01'
  );
}

export class IdempotencyConflict extends Error {
  constructor(readonly stored: StoredIdempotency) {
    super('idempotency conflict');
  }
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

function fromStored(
  existing: StoredIdempotency | null,
  claim: IdempotencyClaim,
): HoldLockResult | null {
  if (!existing) {
    return null;
  }
  if (existing.requestHash !== claim.requestHash) {
    return { kind: 'reuse' };
  }
  return { kind: 'replay', body: existing.body };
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
  const claim =
    idempotencyKey && idempotencyKey.length > 0
      ? claimFor(actor, request, idempotencyKey)
      : undefined;
  try {
    const result = await repo.transaction(async (session) => {
      if (claim) {
        await session.lockIdempotency(claim);
        const replay = fromStored(await session.readIdempotency(claim), claim);
        if (replay) {
          return replay;
        }
      }
      const locked = await session.lockSlot(slot.id);
      if (claim) {
        const replay = fromStored(await session.readIdempotency(claim), claim);
        if (replay) {
          return replay;
        }
      }
      if (!locked || !isHoldable(locked, now)) {
        return { kind: 'unavailable' as const };
      }
      await session.writeHold({
        slotId: slot.id,
        serviceId: request.serviceId,
        userId: actor.id,
        holdExpiresAt,
      });
      if (claim) {
        const conflict = await session.saveIdempotency(claim, {
          id: locked.id,
          practitionerId: locked.practitionerId,
          serviceId: request.serviceId,
          startsAt: locked.startsAt.toISOString(),
          endsAt: locked.endsAt.toISOString(),
          holdExpiresAt: holdExpiresAt.toISOString(),
          state: 'held',
        });
        if (conflict) {
          throw new IdempotencyConflict(conflict);
        }
      }
      return { kind: 'held' as const };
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
    if (error instanceof IdempotencyConflict) {
      if (!claim || error.stored.requestHash !== claim.requestHash) {
        throw new DomainError(
          'idempotency_key_reuse',
          'This Idempotency-Key was already used with a different body.',
        );
      }
      return { hold: holdFromStored(error.stored.body), replayed: true };
    }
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
