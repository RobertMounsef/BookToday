import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { DomainError } from '../src/domain/errors';
import { isCorrelationUuid } from '../src/domain/logger';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const tokens = new Hs256Tokens('local-only-demo-jwt-secret-value');
const bearer = tokens.sign({
  id: '11111111-1111-4111-8111-111111111111',
  role: 'patient',
  clinicId: '33333333-3333-4333-8333-333333333333',
});

describe('contract enforcement', () => {
  it('rejects a malformed hold before the handler runs', async () => {
    const createHold = vi.fn((_req, res) => {
      res.status(201).json({ ok: true });
    });
    const app = createApp({ createHold });

    const response = await request(app)
      .post('/v1/holds')
      .set('Idempotency-Key', 'hold-1')
      .send({ practitionerId: 'not-a-uuid' });

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );
    expect(response.body).toMatchObject({
      status: 400,
      code: 'invalid_request',
      correlationId: response.headers['x-correlation-id'],
    });
    expect(isCorrelationUuid(String(response.body.correlationId))).toBe(true);
    expect(response.body.stack).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain('node_modules');
    expect(createHold).not.toHaveBeenCalled();
  });

  it('hides stack traces and SQL on an unexpected failure', async () => {
    const app = createApp({
      tokens,
      createHold: () => {
        const error = new Error(
          'SELECT password FROM users at C:\\Users\\secret\\app.ts',
        );
        error.stack =
          'Error: SELECT password FROM users\n    at secret (C:\\Users\\secret\\app.ts:10:5)';
        throw error;
      },
    });

    const response = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Idempotency-Key', 'hold-2')
      .send({
        practitionerId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        startsAt: '2026-11-16T14:00:00.000Z',
      });

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      status: 500,
      code: 'internal_error',
      detail: 'Internal server error',
      correlationId: response.headers['x-correlation-id'],
    });
    expect(isCorrelationUuid(String(response.body.correlationId))).toBe(true);
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('SELECT');
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('app.ts');
    expect(response.body.stack).toBeUndefined();
  });

  it('treats an unsupported media type as a client error', async () => {
    const createHold = vi.fn((_req, res) => {
      res.status(201).json({ ok: true });
    });
    const app = createApp({ createHold });

    const response = await request(app)
      .post('/v1/holds')
      .set('Content-Type', 'text/plain')
      .set('Idempotency-Key', 'hold-3')
      .send('not-json');

    expect(response.status).toBe(415);
    expect(response.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );
    expect(response.body).toMatchObject({
      status: 415,
      code: 'invalid_request',
      title: 'Unsupported Media Type',
      correlationId: response.headers['x-correlation-id'],
    });
    expect(isCorrelationUuid(String(response.body.correlationId))).toBe(true);
    expect(createHold).not.toHaveBeenCalled();
  });

  it('maps a domain error code to HTTP without reading the message as SQL', async () => {
    const app = createApp({
      tokens,
      createHold: () => {
        throw new DomainError(
          'slot_unavailable',
          'That time is no longer available.',
        );
      },
    });

    const response = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Idempotency-Key', 'hold-4')
      .send({
        practitionerId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        startsAt: '2026-11-16T14:00:00.000Z',
      });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      status: 409,
      code: 'slot_unavailable',
      detail: 'That time is no longer available.',
    });
    expect(JSON.stringify(response.body)).not.toContain('SELECT');
  });
});
