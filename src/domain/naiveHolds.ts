// Demo-only and unsafe.
// This module reads a slot and then writes a hold without SELECT FOR UPDATE.
// Two concurrent callers can both be told the hold succeeded.
// HOLDS_LOCKING=naive selects this path so the race can be shown.
// Once the protected handler exists, the default configuration must not be this path.

import type { Actor } from './actor';
import { DomainError, type ProblemCode } from './errors';
import { classifyStart, type Schedule } from './scheduleRules';

export const HOLD_TTL_MS = 10 * 60 * 1000;

export type HoldRequest = {
  practitionerId: string;
  serviceId: string;
  startsAt: Date;
};

export type Hold = {
  id: string;
  practitionerId: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  holdExpiresAt: Date;
  state: 'held';
};

export type HoldSlot = {
  id: string;
  practitionerId: string;
  startsAt: Date;
  endsAt: Date;
  state: 'open' | 'held' | 'booked';
  serviceId: string | null;
  heldByUserId: string | null;
  holdExpiresAt: Date | null;
};

export interface NaiveHoldRepository {
  loadSchedule(practitionerId: string, serviceId: string): Promise<Schedule>;
  findSlot(practitionerId: string, startsAt: Date): Promise<HoldSlot | null>;
  writeHold(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
  }): Promise<void>;
}

const DETAILS: Partial<Record<ProblemCode, string>> = {
  outside_working_hours: 'The start time is outside working hours.',
  service_not_offered_by_practitioner:
    'That practitioner does not offer this service.',
  start_not_on_boundary: 'The start time is not on a service boundary.',
  slot_unavailable: 'That time is no longer available.',
};

// This yield exists only to make the race visible. It is not a lock.
export function visibleRacePause(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 1000);
  });
}

export function isHoldable(slot: HoldSlot, now: Date): boolean {
  if (slot.state === 'open') {
    return true;
  }
  if (slot.state !== 'held' || slot.holdExpiresAt === null) {
    return false;
  }
  return slot.holdExpiresAt.getTime() <= now.getTime();
}

export async function prepareHold(
  repo: NaiveHoldRepository,
  request: HoldRequest,
  now: Date,
  options?: { skipAvailability?: boolean },
): Promise<HoldSlot> {
  const schedule = await repo.loadSchedule(
    request.practitionerId,
    request.serviceId,
  );
  const problem = classifyStart(request.startsAt, schedule);
  if (problem) {
    throw new DomainError(problem, DETAILS[problem] ?? 'Request failed');
  }
  const slot = await repo.findSlot(request.practitionerId, request.startsAt);
  if (
    !slot ||
    slot.endsAt.getTime() - slot.startsAt.getTime() !==
      schedule.durationMinutes * 60_000
  ) {
    throw new DomainError(
      slot ? 'start_not_on_boundary' : 'slot_unavailable',
      slot
        ? (DETAILS.start_not_on_boundary ?? 'Request failed')
        : (DETAILS.slot_unavailable ?? 'Request failed'),
    );
  }
  if (!options?.skipAvailability && !isHoldable(slot, now)) {
    throw new DomainError(
      'slot_unavailable',
      DETAILS.slot_unavailable ?? 'That time is no longer available.',
    );
  }
  return slot;
}

export function holdRecord(
  slot: HoldSlot,
  request: HoldRequest,
  holdExpiresAt: Date,
): Hold {
  return {
    id: slot.id,
    practitionerId: slot.practitionerId,
    serviceId: request.serviceId,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    holdExpiresAt,
    state: 'held',
  };
}

export async function createNaiveHold(
  repo: NaiveHoldRepository,
  actor: Actor,
  request: HoldRequest,
  now: Date,
  pause: () => Promise<void> = visibleRacePause,
): Promise<Hold> {
  const slot = await prepareHold(repo, request, now);
  await pause();
  const holdExpiresAt = new Date(now.getTime() + HOLD_TTL_MS);
  await repo.writeHold({
    slotId: slot.id,
    serviceId: request.serviceId,
    userId: actor.id,
    holdExpiresAt,
  });
  return holdRecord(slot, request, holdExpiresAt);
}
