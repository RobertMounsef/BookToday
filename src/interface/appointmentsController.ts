// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import type { Appointment, AppointmentsService } from '../domain/appointments';
import { DomainError } from '../domain/errors';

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
      const body = req.body as { holdId?: string };
      const decision = await appointments.confirm(
        actor,
        body.holdId ?? '',
        req.header('Idempotency-Key') ?? '',
      );
      res
        .status(decision.replayed ? 200 : 201)
        .json(appointmentJson(decision.appointment));
    } catch (error) {
      next(error);
    }
  };
}

function appointmentJson(appointment: Appointment): {
  id: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  state: 'booked';
  version: number;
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
  };
}
