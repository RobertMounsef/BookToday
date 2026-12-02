// Requests travel interface -> domain -> data. Business rules live here, with no Express or SQL imports.

import type { Actor } from './actor';
import { DomainError } from './errors';
import type { NotificationChannel } from './outbox';

export type FailedNotification = {
  id: string;
  appointmentId: string;
  clinicId: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: Date;
  channel: NotificationChannel;
  status: 'failed';
  attemptCount: number;
  lastError: string | null;
  correlationId: string;
  createdAt: Date;
};

export interface FailedNotificationRecords {
  listFailedByClinic(clinicId: string): Promise<FailedNotification[]>;
  findFailedById(id: string): Promise<FailedNotification | null>;
}

export function canViewFailedNotifications(
  actor: Actor,
  clinicId: string,
): boolean {
  return actor.role === 'staff' && actor.clinicId === clinicId;
}

export function assertCanViewFailedNotifications(
  actor: Actor,
  clinicId: string,
): void {
  if (!canViewFailedNotifications(actor, clinicId)) {
    throw new DomainError('not_found', 'Failed notifications not found.');
  }
}

export class FailedNotificationsService {
  constructor(private readonly records: FailedNotificationRecords) {}

  async list(
    actor: Actor,
    requestedClinicId?: string,
  ): Promise<FailedNotification[]> {
    const targetClinicId = requestedClinicId ?? actor.clinicId;
    assertCanViewFailedNotifications(actor, targetClinicId);
    const rows = await this.records.listFailedByClinic(targetClinicId);
    return rows.filter((row) =>
      canViewFailedNotifications(actor, row.clinicId),
    );
  }

  async get(actor: Actor, id: string): Promise<FailedNotification> {
    assertCanViewFailedNotifications(actor, actor.clinicId);
    const row = await this.records.findFailedById(id);
    if (!row || !canViewFailedNotifications(actor, row.clinicId)) {
      throw new DomainError('not_found', 'Failed notification not found.');
    }
    return row;
  }
}
