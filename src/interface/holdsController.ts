// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import { DomainError } from '../domain/errors';
import type { HoldsService } from '../domain/holds';
import type { Hold } from '../domain/naiveHolds';

export function createHoldController(holds: HoldsService): RequestHandler {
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
        practitionerId?: string;
        serviceId?: string;
        startsAt?: string;
      };
      const decision = await holds.createHold(
        actor,
        {
          practitionerId: body.practitionerId ?? '',
          serviceId: body.serviceId ?? '',
          startsAt: new Date(body.startsAt ?? ''),
        },
        req.header('Idempotency-Key') ?? '',
      );
      res.status(decision.replayed ? 200 : 201).json(holdJson(decision.hold));
    } catch (error) {
      next(error);
    }
  };
}

export function holdJson(hold: Hold): {
  id: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  holdExpiresAt: string;
  state: 'held';
} {
  return {
    id: hold.id,
    practitionerId: hold.practitionerId,
    serviceId: hold.serviceId,
    startsAt: hold.startsAt.toISOString(),
    endsAt: hold.endsAt.toISOString(),
    holdExpiresAt: hold.holdExpiresAt.toISOString(),
    state: hold.state,
  };
}
