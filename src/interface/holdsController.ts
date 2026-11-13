// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { HoldsService } from '../domain/holds';

export function createHoldController(holds: HoldsService): RequestHandler {
  return (_req, _res, next) => {
    try {
      holds.createHold();
    } catch (error) {
      next(error);
    }
  };
}
