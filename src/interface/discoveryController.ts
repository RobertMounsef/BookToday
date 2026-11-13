// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { BookableSlot } from '../domain/bookable';
import type { DiscoveryService } from '../domain/discovery';

export function createPractitionerController(
  discovery: DiscoveryService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const practitioners = await discovery.listPractitioners(
        String(req.query.clinicId),
        String(req.query.serviceId),
      );
      res.status(200).json({
        practitioners: practitioners.map((practitioner) => ({
          id: practitioner.id,
          name: practitioner.name,
          clinicId: practitioner.clinicId,
        })),
      });
    } catch (error) {
      next(error);
    }
  };
}

export function createAvailabilityController(
  discovery: DiscoveryService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const slots = await discovery.listAvailability({
        practitionerId: String(req.query.practitionerId),
        serviceId: String(req.query.serviceId),
        from: new Date(String(req.query.from)),
        to: new Date(String(req.query.to)),
      });
      res.status(200).json({ slots: slots.map(slotJson) });
    } catch (error) {
      next(error);
    }
  };
}

function slotJson(slot: BookableSlot): { startsAt: string; endsAt: string } {
  return {
    startsAt: slot.startsAt.toISOString(),
    endsAt: slot.endsAt.toISOString(),
  };
}
