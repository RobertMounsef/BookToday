// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import { isExclusionViolation, type IdempotencyClaim } from './protectedHolds';
import { hashRequestBody } from './requestHash';

export const APPOINTMENT_ENDPOINT = 'POST /v1/appointments';

export type Appointment = {
  id: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  state: 'booked';
  version: number;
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

export interface ConfirmRepository {
  confirmWithLock(input: {
    holdId: string;
    actorId: string;
    now: Date;
    idempotency?: IdempotencyClaim;
  }): Promise<ConfirmLockResult>;
}

// A later issue writes the notification outbox from here.
// This issue does not call a provider or insert a notifications row.
export function recordConfirmationNotification(appointment: Appointment): void {
  void appointment;
}

export class AppointmentsService {
  constructor(
    private readonly bookings: ConfirmRepository,
    private readonly now: () => Date = () => new Date(),
    private readonly notify: (
      appointment: Appointment,
    ) => void = recordConfirmationNotification,
  ) {}

  async confirm(
    actor: Actor,
    holdId: string,
    idempotencyKey: string,
  ): Promise<ConfirmDecision> {
    const claim: IdempotencyClaim | undefined =
      idempotencyKey.length > 0
        ? {
            key: idempotencyKey,
            endpoint: APPOINTMENT_ENDPOINT,
            subject: actor.id,
            requestHash: hashRequestBody({ holdId }),
          }
        : undefined;
    let result: ConfirmLockResult;
    try {
      result = await this.bookings.confirmWithLock({
        holdId,
        actorId: actor.id,
        now: this.now(),
        idempotency: claim,
      });
    } catch (error) {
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
    startsAt: new Date(String(record.startsAt)),
    endsAt: new Date(String(record.endsAt)),
    state: 'booked',
    version: Number(record.version),
  };
}
