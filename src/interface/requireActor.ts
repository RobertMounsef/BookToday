// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { Actor } from '../domain/actor';
import { DomainError } from '../domain/errors';
import type { Hs256Tokens } from '../domain/tokens';

export function requireActor(tokens: Hs256Tokens): RequestHandler {
  return (req, res, next) => {
    const header = req.header('authorization');
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      next(
        new DomainError('unauthorized', 'A valid bearer token is required.'),
      );
      return;
    }
    try {
      const actor: Actor = tokens.verify(match[1]);
      res.locals.actor = actor;
      next();
    } catch (error) {
      next(error);
    }
  };
}
