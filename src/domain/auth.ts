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

// A real scrypt hash of a password that is not a login. Unknown emails are
// checked against it so both failures spend the same time in scrypt.
export const DUMMY_PASSWORD_HASH =
  'scrypt$fQLDCUXo3py5rFIab5qpIQ==$RTflxN8YsntXPSTpoOaIN7fX2JlmPp+zqrT9fqJOQWM=';

type PasswordCheck = (password: string, stored: string) => Promise<boolean>;

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly tokens: Hs256Tokens,
    private readonly checkPassword: PasswordCheck = verifyPassword,
  ) {}

  async login(email: string, password: string): Promise<IssuedToken> {
    const user = await this.users.findByEmail(email);
    const matches = await this.checkPassword(
      password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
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
