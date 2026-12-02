// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import { DomainError } from '../domain/errors';
import type {
  FailedNotification,
  FailedNotificationsService,
} from '../domain/failedNotifications';

export function listFailedNotificationsController(
  notifications: FailedNotificationsService,
): RequestHandler {
  return async (req, res, next) => {
    const actor = res.locals.actor as Actor | undefined;
    if (!actor) {
      next(
        new DomainError('unauthorized', 'A valid bearer token is required.'),
      );
      return;
    }
    try {
      const requestedClinicId =
        typeof req.query.clinicId === 'string' && req.query.clinicId.length > 0
          ? req.query.clinicId
          : undefined;
      const rows = await notifications.list(actor, requestedClinicId);
      res.status(200).json({ notifications: rows.map(failedNotificationJson) });
    } catch (error) {
      next(error);
    }
  };
}

export function getFailedNotificationController(
  notifications: FailedNotificationsService,
): RequestHandler {
  return async (req, res, next) => {
    const actor = res.locals.actor as Actor | undefined;
    if (!actor) {
      next(
        new DomainError('unauthorized', 'A valid bearer token is required.'),
      );
      return;
    }
    try {
      const row = await notifications.get(actor, pathId(req.params.id));
      res.status(200).json(failedNotificationJson(row));
    } catch (error) {
      next(error);
    }
  };
}

function pathId(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function failedNotificationJson(item: FailedNotification): {
  id: string;
  appointmentId: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
  channel: 'email' | 'sms';
  status: 'failed';
  attemptCount: number;
  lastError: string | null;
  correlationId: string;
  createdAt: string;
} {
  return {
    id: item.id,
    appointmentId: item.appointmentId,
    patientId: item.patientId,
    practitionerId: item.practitionerId,
    serviceId: item.serviceId,
    startsAt: item.startsAt.toISOString(),
    channel: item.channel,
    status: item.status,
    attemptCount: item.attemptCount,
    lastError: item.lastError,
    correlationId: item.correlationId,
    createdAt: item.createdAt.toISOString(),
  };
}
