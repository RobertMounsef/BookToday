// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import type { Appointment, AppointmentsService } from '../domain/appointments';
import { DomainError } from '../domain/errors';
import type { NotificationChannel } from '../domain/outbox';

export function createAppointmentController(
  appointments: AppointmentsService,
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
      const body = req.body as {
        holdId?: string;
        preferredChannel?: NotificationChannel;
      };
      const correlationId =
        typeof res.locals.correlationId === 'string'
          ? res.locals.correlationId
          : undefined;
      const decision = await appointments.confirm(
        actor,
        body.holdId ?? '',
        req.header('Idempotency-Key') ?? '',
        correlationId,
        body.preferredChannel,
      );
      res
        .status(decision.replayed ? 200 : 201)
        .json(appointmentJson(decision.appointment));
    } catch (error) {
      next(error);
    }
  };
}

export function listAppointmentsController(
  appointments: AppointmentsService,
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
      const rows = await appointments.list(
        actor,
        new Date(String(req.query.from)),
        new Date(String(req.query.to)),
      );
      res.status(200).json({ appointments: rows.map(appointmentJson) });
    } catch (error) {
      next(error);
    }
  };
}

export function getAppointmentController(
  appointments: AppointmentsService,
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
      const appointment = await appointments.get(actor, pathId(req.params.id));
      res.status(200).json(appointmentJson(appointment));
    } catch (error) {
      next(error);
    }
  };
}

export function cancelAppointmentController(
  appointments: AppointmentsService,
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
      const correlationId =
        typeof res.locals.correlationId === 'string'
          ? res.locals.correlationId
          : undefined;
      const appointment = await appointments.cancel(
        actor,
        pathId(req.params.id),
        Number(req.query.version),
        correlationId,
      );
      res.status(200).json(appointmentJson(appointment));
    } catch (error) {
      next(error);
    }
  };
}

export function rescheduleAppointmentController(
  appointments: AppointmentsService,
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
      const body = req.body as { startsAt?: string; version?: number };
      const correlationId =
        typeof res.locals.correlationId === 'string'
          ? res.locals.correlationId
          : undefined;
      const appointment = await appointments.reschedule(
        actor,
        pathId(req.params.id),
        {
          startsAt: new Date(String(body.startsAt)),
          version: Number(body.version),
          idempotencyKey: req.header('Idempotency-Key') ?? '',
          correlationId,
        },
      );
      res.status(200).json(appointmentJson(appointment));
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

function appointmentJson(appointment: Appointment): {
  id: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  state: 'booked' | 'cancelled';
  version: number;
  preferredChannel: NotificationChannel;
} {
  return {
    id: appointment.id,
    patientId: appointment.patientId,
    practitionerId: appointment.practitionerId,
    serviceId: appointment.serviceId,
    startsAt: appointment.startsAt.toISOString(),
    endsAt: appointment.endsAt.toISOString(),
    state: appointment.state,
    version: appointment.version,
    preferredChannel: appointment.preferredChannel ?? 'email',
  };
}
