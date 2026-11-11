// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import { verifyPassword } from './password';
import { Hs256Tokens, TOKEN_TTL_SECONDS } from './tokens';
import type { UserRepository } from './userRepository';

export type IssuedToken = {
  accessToken: string;
  expiresIn: number;
};

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly tokens: Hs256Tokens,
  ) {}

  async login(email: string, password: string): Promise<IssuedToken> {
    const user = await this.users.findByEmail(email);
    const matches =
      user !== null && (await verifyPassword(password, user.passwordHash));
    if (!user || !matches) {
      throw new DomainError('unauthorized', 'Invalid email or password.');
    }
    if (user.role !== 'patient' && user.role !== 'staff') {
      throw new DomainError('unauthorized', 'Invalid email or password.');
    }
    const actor: Actor = {
      id: user.id,
      role: user.role,
      clinicId: user.clinicId,
    };
    return {
      accessToken: this.tokens.sign(actor),
      expiresIn: TOKEN_TTL_SECONDS,
    };
  }
}
