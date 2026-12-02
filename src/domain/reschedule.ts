// Requests travel interface -> domain -> data. Business rules live here, with no Express or SQL imports.

import type { Actor } from './actor';
import { DomainError } from './errors';
import { isHoldable, prepareHold, type HoldSlot } from './naiveHolds';
import {
  confirmationDraft,
  type NotificationChannel,
  type NotificationDraft,
} from './outbox';
import {
  IdempotencyConflict,
  isExclusionViolation,
  type IdempotencyClaim,
  type StoredIdempotency,
} from './protectedHolds';
import { reminderDraft } from './reminders';
import { hashRequestBody } from './requestHash';
import type { Schedule } from './scheduleRules';

export const RESCHEDULE_ENDPOINT = 'POST /v1/appointments/:id/reschedule';

export type ReschedulableAppointment = {
  id: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  clinicId: string;
  startsAt: Date;
  endsAt: Date;
  state: 'booked' | 'cancelled';
  version: number;
  preferredChannel?: NotificationChannel;
};

export type LockedAppointment = ReschedulableAppointment & {
  timeSlotId: string;
};

export interface RescheduleSession {
  lockIdempotency(claim: IdempotencyClaim): Promise<void>;
  readIdempotency(claim: IdempotencyClaim): Promise<StoredIdempotency | null>;
  saveIdempotency(
    claim: IdempotencyClaim,
    body: unknown,
  ): Promise<StoredIdempotency | null>;
  lockAppointment(id: string): Promise<LockedAppointment | null>;
  lockSlots(slotIds: string[]): Promise<Map<string, HoldSlot>>;
  releaseSlot(slotId: string): Promise<void>;
  bookSlot(slotId: string, serviceId: string): Promise<void>;
  moveAppointment(input: {
    id: string;
    version: number;
    newSlotId: string;
  }): Promise<{ version: number } | null>;
  dropPendingReminders(appointmentId: string): Promise<void>;
  insertNotification(draft: NotificationDraft): Promise<void>;
}

export interface RescheduleRepository {
  loadSchedule(practitionerId: string, serviceId: string): Promise<Schedule>;
  findSlot(practitionerId: string, startsAt: Date): Promise<HoldSlot | null>;
  reschedule<T>(run: (session: RescheduleSession) => Promise<T>): Promise<T>;
}

export type RescheduleLockResult =
  | { kind: 'rescheduled'; appointment: ReschedulableAppointment }
  | { kind: 'replay'; body: unknown }
  | { kind: 'reuse' }
  | { kind: 'missing' }
  | { kind: 'stale' }
  | { kind: 'unavailable' };

class StaleAppointmentRollback extends Error {
  constructor() {
    super('stale appointment');
  }
}

// Locking both slot rows in deterministic ascending id order prevents deadlocks
// when two reschedules move between the same pair of slots in opposite directions.
export function orderedSlotIds(firstId: string, secondId: string): string[] {
  if (firstId === secondId) {
    return [firstId];
  }
  return firstId < secondId ? [firstId, secondId] : [secondId, firstId];
}

export async function runReschedule(input: {
  actor: Actor;
  appointment: ReschedulableAppointment;
  startsAt: Date;
  version: number;
  idempotencyKey: string;
  correlationId?: string;
  now: Date;
  reminderLeadMs: number;
  reminderDemoDelayMs?: number;
  canAct: (actor: Actor, appointment: ReschedulableAppointment) => boolean;
  repo: RescheduleRepository;
}): Promise<ReschedulableAppointment> {
  const { actor, appointment, startsAt, version, idempotencyKey, now, repo } =
    input;
  const targetSlot = await prepareHold(
    {
      loadSchedule: (practitionerId, serviceId) =>
        repo.loadSchedule(practitionerId, serviceId),
      findSlot: (practitionerId, start) => repo.findSlot(practitionerId, start),
      writeHold: async () => undefined,
    },
    {
      practitionerId: appointment.practitionerId,
      serviceId: appointment.serviceId,
      startsAt,
    },
    now,
    { skipAvailability: true },
  );

  const claim: IdempotencyClaim | undefined =
    idempotencyKey.length > 0
      ? {
          key: idempotencyKey,
          endpoint: RESCHEDULE_ENDPOINT,
          subject: actor.id,
          requestHash: hashRequestBody({
            appointmentId: appointment.id,
            startsAt: startsAt.toISOString(),
            version,
          }),
        }
      : undefined;

  let result: RescheduleLockResult;
  try {
    result = await repo.reschedule(async (session) => {
      if (claim) {
        await session.lockIdempotency(claim);
        const replay = storedDecision(
          await session.readIdempotency(claim),
          claim,
        );
        if (replay) {
          return replay;
        }
      }

      const current = await session.lockAppointment(appointment.id);
      if (claim) {
        const replay = storedDecision(
          await session.readIdempotency(claim),
          claim,
        );
        if (replay) {
          return replay;
        }
      }
      if (!current || !input.canAct(actor, current)) {
        return { kind: 'missing' };
      }
      if (current.state !== 'booked' || current.version !== version) {
        return { kind: 'stale' };
      }

      const slotIds = orderedSlotIds(current.timeSlotId, targetSlot.id);
      const lockedSlots = await session.lockSlots(slotIds);
      const lockedTarget = lockedSlots.get(targetSlot.id);
      if (!lockedTarget || !isHoldable(lockedTarget, now)) {
        return { kind: 'unavailable' };
      }

      // Release the old slot before booking the new one inside the same transaction
      // so there is never a window where both slots are booked.
      await session.releaseSlot(current.timeSlotId);
      await session.bookSlot(lockedTarget.id, current.serviceId);

      const moved = await session.moveAppointment({
        id: current.id,
        version,
        newSlotId: lockedTarget.id,
      });
      if (!moved) {
        throw new StaleAppointmentRollback();
      }

      const updated: ReschedulableAppointment = {
        id: current.id,
        patientId: current.patientId,
        practitionerId: current.practitionerId,
        serviceId: current.serviceId,
        clinicId: current.clinicId,
        startsAt: lockedTarget.startsAt,
        endsAt: lockedTarget.endsAt,
        state: 'booked',
        version: moved.version,
        preferredChannel: current.preferredChannel ?? 'email',
      };

      await session.dropPendingReminders(updated.id);
      await session.insertNotification(
        confirmationDraft(updated, input.correlationId),
      );
      await session.insertNotification(
        reminderDraft(updated, input.reminderLeadMs, {
          now,
          demoDelayMs: input.reminderDemoDelayMs,
          correlationId: input.correlationId,
        }),
      );

      if (claim) {
        const conflict = await session.saveIdempotency(claim, {
          ...updated,
          startsAt: updated.startsAt.toISOString(),
          endsAt: updated.endsAt.toISOString(),
        });
        if (conflict) {
          throw new IdempotencyConflict(conflict);
        }
      }

      return { kind: 'rescheduled', appointment: updated };
    });
  } catch (error) {
    if (error instanceof IdempotencyConflict) {
      if (!claim || error.stored.requestHash !== claim.requestHash) {
        throw new DomainError(
          'idempotency_key_reuse',
          'This Idempotency-Key was already used with a different body.',
        );
      }
      return appointmentFromStored(error.stored.body);
    }
    if (error instanceof StaleAppointmentRollback) {
      throw new DomainError(
        'stale_appointment',
        'The appointment was updated by someone else.',
      );
    }
    if (isExclusionViolation(error)) {
      throw new DomainError(
        'slot_unavailable',
        'That time is no longer available.',
      );
    }
    throw error;
  }

  if (result.kind === 'replay') {
    return appointmentFromStored(result.body);
  }
  if (result.kind === 'reuse') {
    throw new DomainError(
      'idempotency_key_reuse',
      'This Idempotency-Key was already used with a different body.',
    );
  }
  if (result.kind === 'missing') {
    throw new DomainError('not_found', 'Appointment not found.');
  }
  if (result.kind === 'stale') {
    throw new DomainError(
      'stale_appointment',
      'The appointment was updated by someone else.',
    );
  }
  if (result.kind === 'unavailable') {
    throw new DomainError(
      'slot_unavailable',
      'That time is no longer available.',
    );
  }
  return result.appointment;
}

function storedDecision(
  existing: StoredIdempotency | null,
  claim: IdempotencyClaim,
): RescheduleLockResult | null {
  if (!existing) {
    return null;
  }
  if (existing.requestHash !== claim.requestHash) {
    return { kind: 'reuse' };
  }
  return { kind: 'replay', body: existing.body };
}

function appointmentFromStored(body: unknown): ReschedulableAppointment {
  if (typeof body !== 'object' || body === null) {
    throw new DomainError(
      'internal_error',
      'Stored appointment could not be read.',
    );
  }
  const record = body as Record<string, unknown>;
  return {
    id: String(record.id),
    patientId: String(record.patientId),
    practitionerId: String(record.practitionerId),
    serviceId: String(record.serviceId),
    clinicId: String(record.clinicId ?? ''),
    startsAt: new Date(String(record.startsAt)),
    endsAt: new Date(String(record.endsAt)),
    state: 'booked',
    version: Number(record.version),
    preferredChannel: record.preferredChannel === 'sms' ? 'sms' : 'email',
  };
}
