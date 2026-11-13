// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import { DomainError } from '../domain/errors';
import type { HoldsService } from '../domain/holds';

export function createHoldController(holds: HoldsService): RequestHandler {
  return (_req, res, next) => {
    const actor = res.locals.actor as Actor | undefined;
    if (!actor) {
      next(
        new DomainError('unauthorized', 'A valid bearer token is required.'),
      );
      return;
    }
    try {
      holds.createHold(actor);
    } catch (error) {
      next(error);
    }
  };
}
