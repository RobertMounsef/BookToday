// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { Request, RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import { DomainError } from '../domain/errors';
import type { RateLimiter, RateLimitSwitch } from '../domain/rateLimit';

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function enforce(
  limiter: RateLimiter,
  rateLimitSwitch: RateLimitSwitch,
  keyOf: (req: Request, actor?: Actor) => string,
): RequestHandler {
  return (req, res, next) => {
    if (!rateLimitSwitch.isEnabled()) {
      next();
      return;
    }
    const actor = res.locals.actor as Actor | undefined;
    const decision = limiter.consume(keyOf(req, actor));
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      next(
        new DomainError(
          'rate_limited',
          'Too many requests. Please wait before trying again.',
        ),
      );
      return;
    }
    next();
  };
}

export function rateLimitByActor(
  limiter: RateLimiter,
  rateLimitSwitch: RateLimitSwitch,
): RequestHandler {
  return enforce(
    limiter,
    rateLimitSwitch,
    (req, actor) => actor?.id ?? clientIp(req),
  );
}

export function rateLimitByIp(
  limiter: RateLimiter,
  rateLimitSwitch: RateLimitSwitch,
): RequestHandler {
  return enforce(limiter, rateLimitSwitch, (req) => clientIp(req));
}
