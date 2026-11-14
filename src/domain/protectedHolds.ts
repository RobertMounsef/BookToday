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

export interface HoldWrite {
  slotId: string;
  serviceId: string;
  userId: string;
  holdExpiresAt: Date;
}

// The data layer opens the transaction and locks the row.
// This session is how the domain reads that row and asks for the write.
export interface HoldSession {
  lockSlot(slotId: string): Promise<HoldSlot | null>;
  writeHold(input: HoldWrite): Promise<void>;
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

export async function createProtectedHold(
  repo: ProtectedHoldRepository,
  actor: Actor,
  request: HoldRequest,
  now: Date,
): Promise<Hold> {
  const slot = await prepareHold(repo, request, now);
  const holdExpiresAt = new Date(now.getTime() + HOLD_TTL_MS);
  try {
    const result = await repo.transaction(async (session) => {
      const locked = await session.lockSlot(slot.id);
      if (!locked || !isHoldable(locked, now)) {
        return 'unavailable';
      }
      await session.writeHold({
        slotId: slot.id,
        serviceId: request.serviceId,
        userId: actor.id,
        holdExpiresAt,
      });
      return 'held';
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
