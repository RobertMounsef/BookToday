// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import type { Actor } from './actor';
import { DomainError } from './errors';

export const TOKEN_ISSUER = 'booktoday';
export const TOKEN_AUDIENCE = 'booktoday-api';
export const TOKEN_TTL_SECONDS = 30 * 60;

export class Hs256Tokens {
  constructor(private readonly secret: string) {}

  sign(actor: Actor): string {
    return jwt.sign(
      { role: actor.role, clinic_id: actor.clinicId },
      this.secret,
      {
        algorithm: 'HS256',
        expiresIn: TOKEN_TTL_SECONDS,
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
        subject: actor.id,
        jwtid: randomUUID(),
      },
    );
  }

  // algorithms is pinned to HS256, so an unsigned "none" token is rejected.
  verify(token: string): Actor {
    try {
      const decoded = jwt.verify(token, this.secret, {
        algorithms: ['HS256'],
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
      });
      if (typeof decoded === 'string') {
        throw new Error('unexpected token payload');
      }
      if (typeof decoded.sub !== 'string' || decoded.sub.length === 0) {
        throw new Error('missing sub');
      }
      if (typeof decoded.jti !== 'string' || decoded.jti.length === 0) {
        throw new Error('missing jti');
      }
      if (decoded.role !== 'patient' && decoded.role !== 'staff') {
        throw new Error('missing role');
      }
      if (
        typeof decoded.clinic_id !== 'string' ||
        decoded.clinic_id.length === 0
      ) {
        throw new Error('missing clinic');
      }
      return {
        id: decoded.sub,
        role: decoded.role,
        clinicId: decoded.clinic_id,
      };
    } catch (error) {
      if (error instanceof DomainError) {
        throw error;
      }
      throw new DomainError(
        'unauthorized',
        'A valid bearer token is required.',
      );
    }
  }
}
