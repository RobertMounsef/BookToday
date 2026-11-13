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

export type HoldLockResult = 'held' | 'unavailable';

export interface ProtectedHoldRepository extends NaiveHoldRepository {
  holdWithLock(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
    now: Date;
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

export async function createProtectedHold(
  repo: ProtectedHoldRepository,
  actor: Actor,
  request: HoldRequest,
  now: Date,
): Promise<Hold> {
  const slot = await prepareHold(repo, request, now);
  const holdExpiresAt = new Date(now.getTime() + HOLD_TTL_MS);
  try {
    const result = await repo.holdWithLock({
      slotId: slot.id,
      serviceId: request.serviceId,
      userId: actor.id,
      holdExpiresAt,
      now,
    });
    if (result !== 'held') {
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
  return holdRecord(slot, request, holdExpiresAt);
}
