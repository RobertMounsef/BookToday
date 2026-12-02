// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import {
  cancellationDraft,
  confirmationDraft,
  type NotificationChannel,
  type NotificationDraft,
} from './outbox';
import { DEFAULT_REMINDER_LEAD_MS, reminderDraft } from './reminders';
import { runReschedule, type RescheduleRepository } from './reschedule';
import {
  IdempotencyConflict,
  isExclusionViolation,
  type HoldSession,
  type IdempotencyClaim,
  type StoredIdempotency,
} from './protectedHolds';
import { hashRequestBody } from './requestHash';

export const APPOINTMENT_ENDPOINT = 'POST /v1/appointments';

export type Appointment = {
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

export type ConfirmDecision = {
  appointment: Appointment;
  replayed: boolean;
};

export type ConfirmLockResult =
  | { kind: 'confirmed'; appointment: Appointment }
  | { kind: 'replay'; body: unknown }
  | { kind: 'reuse' }
  | { kind: 'missing' }
  | { kind: 'expired' };

export interface BookingSession extends HoldSession {
  insertAppointment(input: {
    timeSlotId: string;
    patientId: string;
    serviceId: string;
    preferredChannel?: NotificationChannel;
  }): Promise<{ id: string; version: number }>;
  markSlotBooked(slotId: string): Promise<void>;
  insertNotification(draft: NotificationDraft): Promise<void>;
}

export interface ConfirmRepository {
  book<T>(run: (session: BookingSession) => Promise<T>): Promise<T>;
}

// The outbox row is inserted in the booking transaction.
// This hook does not call a provider.
export function recordConfirmationNotification(appointment: Appointment): void {
  void appointment;
}

// The cancellation row is inserted in the cancel transaction.
// This hook does not call a provider.
export function recordCancellationNotice(appointment: Appointment): void {
  void appointment;
}

export function canAct(actor: Actor, appointment: Appointment): boolean {
  const patientOwnsIt =
    actor.role === 'patient' && actor.id === appointment.patientId;
  const staffInClinic =
    actor.role === 'staff' &&
    appointment.clinicId.length > 0 &&
    actor.clinicId === appointment.clinicId;
  return patientOwnsIt || staffInClinic;
}

export function assertCanAct(actor: Actor, appointment: Appointment): void {
  if (!canAct(actor, appointment)) {
    throw new DomainError('not_found', 'Appointment not found.');
  }
}

export interface AppointmentRecords {
  findById(id: string): Promise<Appointment | null>;
  listBetween(from: Date, to: Date): Promise<Appointment[]>;
  // Zero rows means the version did not match. The row is left unchanged.
  cancel(input: {
    id: string;
    version: number;
    notification: NotificationDraft;
  }): Promise<Appointment | null>;
}

export class AppointmentsService {
  constructor(
    private readonly bookings: ConfirmRepository,
    private readonly now: () => Date = () => new Date(),
    private readonly notify: (
      appointment: Appointment,
    ) => void = recordConfirmationNotification,
    private readonly records: AppointmentRecords = {
      async findById() {
        return null;
      },
      async listBetween() {
        return [];
      },
      async cancel() {
        return null;
      },
    },
    private readonly notifyCancellation: (
      appointment: Appointment,
    ) => void = recordCancellationNotice,
    private readonly reminderLeadMs = DEFAULT_REMINDER_LEAD_MS,
    private readonly reminderDemoDelayMs?: number,
    private readonly rescheduler?: RescheduleRepository,
  ) {}

  async confirm(
    actor: Actor,
    holdId: string,
    idempotencyKey: string,
    correlationId?: string,
    preferredChannel?: NotificationChannel,
  ): Promise<ConfirmDecision> {
    const channel: NotificationChannel = preferredChannel ?? 'email';
    const claim: IdempotencyClaim | undefined =
      idempotencyKey.length > 0
        ? {
            key: idempotencyKey,
            endpoint: APPOINTMENT_ENDPOINT,
            subject: actor.id,
            requestHash: hashRequestBody(
              channel === 'email'
                ? { holdId }
                : { holdId, preferredChannel: channel },
            ),
          }
        : undefined;
    let result: ConfirmLockResult;
    try {
      result = await this.bookings.book(async (session) => {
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
        const row = await session.lockSlot(holdId);
        if (claim) {
          const replay = storedDecision(
            await session.readIdempotency(claim),
            claim,
          );
          if (replay) {
            return replay;
          }
        }
        if (
          !row ||
          row.state !== 'held' ||
          row.heldByUserId !== actor.id ||
          row.serviceId === null
        ) {
          return { kind: 'missing' };
        }
        if (
          row.holdExpiresAt === null ||
          row.holdExpiresAt.getTime() <= this.now().getTime()
        ) {
          return { kind: 'expired' };
        }
        const inserted = await session.insertAppointment({
          timeSlotId: row.id,
          patientId: actor.id,
          serviceId: row.serviceId,
          preferredChannel: channel,
        });
        await session.markSlotBooked(row.id);
        const appointment: Appointment = {
          id: inserted.id,
          patientId: actor.id,
          practitionerId: row.practitionerId,
          serviceId: row.serviceId,
          clinicId: actor.clinicId,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          state: 'booked',
          version: inserted.version,
          preferredChannel: channel,
        };
        if (claim) {
          const conflict = await session.saveIdempotency(claim, {
            ...appointment,
            startsAt: appointment.startsAt.toISOString(),
            endsAt: appointment.endsAt.toISOString(),
          });
          if (conflict) {
            throw new IdempotencyConflict(conflict);
          }
        }
        await session.insertNotification(
          confirmationDraft(appointment, correlationId),
        );
        await session.insertNotification(
          reminderDraft(appointment, this.reminderLeadMs, {
            now: this.now(),
            demoDelayMs: this.reminderDemoDelayMs,
            correlationId,
          }),
        );
        return { kind: 'confirmed', appointment };
      });
    } catch (error) {
      if (error instanceof IdempotencyConflict) {
        if (!claim || error.stored.requestHash !== claim.requestHash) {
          throw new DomainError(
            'idempotency_key_reuse',
            'This Idempotency-Key was already used with a different body.',
          );
        }
        return {
          appointment: appointmentFromStored(error.stored.body),
          replayed: true,
        };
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
      return {
        appointment: appointmentFromStored(result.body),
        replayed: true,
      };
    }
    if (result.kind === 'reuse') {
      throw new DomainError(
        'idempotency_key_reuse',
        'This Idempotency-Key was already used with a different body.',
      );
    }
    if (result.kind === 'missing') {
      throw new DomainError('not_found', 'Hold not found.');
    }
    if (result.kind === 'expired') {
      throw new DomainError(
        'slot_unavailable',
        'That time is no longer available.',
      );
    }
    this.notify(result.appointment);
    return { appointment: result.appointment, replayed: false };
  }

  async list(actor: Actor, from: Date, to: Date): Promise<Appointment[]> {
    const rows = await this.records.listBetween(from, to);
    return rows.filter((row) => canAct(actor, row));
  }

  async get(actor: Actor, id: string): Promise<Appointment> {
    const appointment = await this.records.findById(id);
    if (!appointment) {
      throw new DomainError('not_found', 'Appointment not found.');
    }
    assertCanAct(actor, appointment);
    return appointment;
  }

  async cancel(
    actor: Actor,
    id: string,
    version: number,
    correlationId?: string,
  ): Promise<Appointment> {
    const appointment = await this.records.findById(id);
    if (!appointment) {
      throw new DomainError('not_found', 'Appointment not found.');
    }
    assertCanAct(actor, appointment);
    const updated = await this.records.cancel({
      id,
      version,
      notification: cancellationDraft(appointment, correlationId),
    });
    if (!updated) {
      throw new DomainError(
        'stale_appointment',
        'The appointment was updated by someone else.',
      );
    }
    this.notifyCancellation(updated);
    return updated;
  }

  async reschedule(
    actor: Actor,
    id: string,
    input: {
      startsAt: Date;
      version: number;
      idempotencyKey: string;
      correlationId?: string;
    },
  ): Promise<Appointment> {
    const appointment = await this.records.findById(id);
    if (!appointment) {
      throw new DomainError('not_found', 'Appointment not found.');
    }
    assertCanAct(actor, appointment);
    if (!this.rescheduler) {
      throw new DomainError(
        'internal_error',
        'Reschedule repository is not configured.',
      );
    }
    return runReschedule({
      actor,
      appointment,
      startsAt: input.startsAt,
      version: input.version,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
      now: this.now(),
      reminderLeadMs: this.reminderLeadMs,
      reminderDemoDelayMs: this.reminderDemoDelayMs,
      canAct,
      repo: this.rescheduler,
    });
  }
}

function storedDecision(
  existing: StoredIdempotency | null,
  claim: IdempotencyClaim,
): ConfirmLockResult | null {
  if (!existing) {
    return null;
  }
  if (existing.requestHash !== claim.requestHash) {
    return { kind: 'reuse' };
  }
  return { kind: 'replay', body: existing.body };
}

function appointmentFromStored(body: unknown): Appointment {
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
