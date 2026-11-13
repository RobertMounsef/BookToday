import { describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { AuthService, DUMMY_PASSWORD_HASH } from '../src/domain/auth';
import { hashPassword } from '../src/domain/password';
import {
  Hs256Tokens,
  TOKEN_AUDIENCE,
  TOKEN_ISSUER,
  TOKEN_TTL_SECONDS,
} from '../src/domain/tokens';
import type { UserRecord, UserRepository } from '../src/domain/userRepository';
import { createApp } from '../src/interface/app';

const SECRET = 'local-only-demo-jwt-secret-value';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CLINIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const holdBody = {
  practitionerId: '11111111-1111-4111-8111-111111111111',
  serviceId: '22222222-2222-4222-8222-222222222222',
  startsAt: '2026-11-16T14:00:00.000Z',
};

function claims(overrides: Record<string, unknown> = {}) {
  return {
    role: 'patient',
    clinic_id: CLINIC_ID,
    ...overrides,
  };
}

function signWith(
  secret: string,
  options: jwt.SignOptions = {},
  payload: Record<string, unknown> = claims(),
): string {
  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn: TOKEN_TTL_SECONDS,
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
    subject: USER_ID,
    jwtid: 'jti-1',
    ...options,
  });
}

function unsignedToken(): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'none', typ: 'JWT' }),
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      ...claims(),
      sub: USER_ID,
      iss: TOKEN_ISSUER,
      aud: TOKEN_AUDIENCE,
      exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
      jti: 'jti-none',
    }),
  ).toString('base64url');
  return `${header}.${payload}.`;
}

describe('login', () => {
  it('issues an HS256 token that lasts 30 minutes', async () => {
    const passwordHash = await hashPassword('demo-patient');
    const users: UserRepository = {
      async findByEmail(email) {
        if (email !== 'ada.patient@booktoday.local') {
          return null;
        }
        return {
          id: USER_ID,
          email,
          passwordHash,
          role: 'patient',
          clinicId: CLINIC_ID,
        };
      },
    };
    const tokens = new Hs256Tokens(SECRET);
    const issued = await new AuthService(users, tokens).login(
      'ada.patient@booktoday.local',
      'demo-patient',
    );

    expect(issued.expiresIn).toBe(TOKEN_TTL_SECONDS);
    expect(tokens.verify(issued.accessToken)).toEqual({
      id: USER_ID,
      role: 'patient',
      clinicId: CLINIC_ID,
    });
    const [headerPart, payloadPart] = issued.accessToken.split('.');
    const header = JSON.parse(
      Buffer.from(headerPart, 'base64url').toString(),
    ) as { alg: string };
    const payload = JSON.parse(
      Buffer.from(payloadPart, 'base64url').toString(),
    ) as { exp: number; iat: number; iss: string; aud: string; jti: string };
    expect(header.alg).toBe('HS256');
    expect(payload.iss).toBe(TOKEN_ISSUER);
    expect(payload.aud).toBe(TOKEN_AUDIENCE);
    expect(payload.exp - payload.iat).toBe(TOKEN_TTL_SECONDS);
    expect(payload.jti.length).toBeGreaterThan(0);
  });

  it('uses the same message for a wrong password and an unknown email', async () => {
    const passwordHash = await hashPassword('demo-patient');
    const record: UserRecord = {
      id: USER_ID,
      email: 'ada.patient@booktoday.local',
      passwordHash,
      role: 'patient',
      clinicId: CLINIC_ID,
    };
    const users: UserRepository = {
      async findByEmail(email) {
        return email === record.email ? record : null;
      },
    };
    const auth = new AuthService(users, new Hs256Tokens(SECRET));

    await expect(
      auth.login(record.email, 'wrong-password'),
    ).rejects.toMatchObject({
      code: 'unauthorized',
      message: 'Invalid email or password.',
    });
    await expect(
      auth.login('missing@booktoday.local', 'demo-patient'),
    ).rejects.toMatchObject({
      code: 'unauthorized',
      message: 'Invalid email or password.',
    });
  });

  it('still runs the password check when the email is unknown', async () => {
    const checkPassword = vi.fn(async () => false);
    const users: UserRepository = {
      async findByEmail() {
        return null;
      },
    };
    const auth = new AuthService(users, new Hs256Tokens(SECRET), checkPassword);

    await expect(
      auth.login('missing@booktoday.local', 'demo-patient'),
    ).rejects.toMatchObject({
      code: 'unauthorized',
      message: 'Invalid email or password.',
    });
    expect(checkPassword).toHaveBeenCalledWith(
      'demo-patient',
      DUMMY_PASSWORD_HASH,
    );
  });
});

describe('protected holds', () => {
  const tokens = new Hs256Tokens(SECRET);

  async function postHold(authorization?: string) {
    const createHold = vi.fn((_req, res) => {
      res.status(201).json({ ok: true });
    });
    const app = createApp({ tokens, createHold });
    const call = request(app)
      .post('/v1/holds')
      .set('Idempotency-Key', 'hold-auth')
      .send(holdBody);
    if (authorization !== undefined) {
      call.set('Authorization', authorization);
    }
    const response = await call;
    return { response, createHold };
  }

  it.each([
    ['a missing token', undefined],
    ['an expired token', `Bearer ${signWith(SECRET, { expiresIn: -10 })}`],
    [
      'a forged signature',
      `Bearer ${signWith('other-local-demo-jwt-secret-value')}`,
    ],
    ['an unsigned token', `Bearer ${unsignedToken()}`],
  ])('returns 401 for %s', async (_name, authorization) => {
    const { response, createHold } = await postHold(authorization);

    expect(response.status).toBe(401);
    expect(response.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );
    expect(response.body).toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    expect(response.body.stack).toBeUndefined();
    expect(createHold).not.toHaveBeenCalled();
  });

  it('returns a bearer token from POST /v1/auth/token', async () => {
    const passwordHash = await hashPassword('demo-staff');
    const users: UserRepository = {
      async findByEmail() {
        return {
          id: USER_ID,
          email: 'staff@booktoday.local',
          passwordHash,
          role: 'staff',
          clinicId: CLINIC_ID,
        };
      },
    };
    const app = createApp({
      auth: new AuthService(users, tokens),
      tokens,
    });

    const response = await request(app).post('/v1/auth/token').send({
      email: 'staff@booktoday.local',
      password: 'demo-staff',
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: TOKEN_TTL_SECONDS,
    });
    expect(tokens.verify(response.body.accessToken as string).role).toBe(
      'staff',
    );
  });
});
