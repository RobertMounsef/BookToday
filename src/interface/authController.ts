// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import type { AuthService } from '../domain/auth';

export function createTokenController(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    try {
      const body = req.body as { email?: string; password?: string };
      const issued = await auth.login(body.email ?? '', body.password ?? '');
      res.status(200).json({
        accessToken: issued.accessToken,
        tokenType: 'Bearer',
        expiresIn: issued.expiresIn,
      });
    } catch (error) {
      next(error);
    }
  };
}
