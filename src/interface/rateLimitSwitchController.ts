// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import { DomainError } from '../domain/errors';
import {
  assertStaffCanToggleRateLimit,
  type RateLimitSwitch,
} from '../domain/rateLimit';

function actorOf(res: { locals: { actor?: Actor } }): Actor | undefined {
  return res.locals.actor;
}

export function readRateLimitSwitchController(
  rateLimitSwitch: RateLimitSwitch,
): RequestHandler {
  return (_req, res, next) => {
    const actor = actorOf(res);
    if (!actor) {
      next(
        new DomainError('unauthorized', 'A valid bearer token is required.'),
      );
      return;
    }
    try {
      assertStaffCanToggleRateLimit(actor);
      res.status(200).json({ enabled: rateLimitSwitch.isEnabled() });
    } catch (error) {
      next(error);
    }
  };
}

export function setRateLimitSwitchController(
  rateLimitSwitch: RateLimitSwitch,
): RequestHandler {
  return (req, res, next) => {
    const actor = actorOf(res);
    if (!actor) {
      next(
        new DomainError('unauthorized', 'A valid bearer token is required.'),
      );
      return;
    }
    const enabled = (req.body as { enabled?: unknown }).enabled;
    if (typeof enabled !== 'boolean') {
      next(
        new DomainError('invalid_request', 'enabled must be true or false.'),
      );
      return;
    }
    try {
      assertStaffCanToggleRateLimit(actor);
      rateLimitSwitch.setEnabled(enabled);
      res.status(200).json({ enabled: rateLimitSwitch.isEnabled() });
    } catch (error) {
      next(error);
    }
  };
}
