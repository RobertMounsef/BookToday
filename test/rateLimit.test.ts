import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { DiscoveryService } from '../src/domain/discovery';
import { RateLimiter, RateLimitSwitch } from '../src/domain/rateLimit';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const clinicId = '10000000-0000-4000-8000-000000000001';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';

const ada = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId,
};
const staff = {
  id: '40000000-0000-4000-8000-000000000001',
  role: 'staff' as const,
  clinicId,
};
const ben = {
  id: '40000000-0000-4000-8000-000000000003',
  role: 'patient' as const,
  clinicId,
};

const holdBody = {
  practitionerId,
  serviceId,
  startsAt: '2026-01-12T14:00:00.000Z',
};

describe('rate limiting', () => {
  it('returns 429 rate_limited on the 11th hold request in a minute without calling the hold handler', async () => {
    let now = 1_700_000_000_000;
    const tokens = new Hs256Tokens('test-secret-that-is-32-chars-long');
    const createHold = vi.fn((_req, res) => {
      res.status(201).json({ id: 'hold-ok' });
    });
    const app = createApp({
      tokens,
      createHold,
      holdRateLimit: new RateLimiter({ limit: 10, now: () => now }),
    });
    const adaToken = tokens.sign(ada);
    const benToken = tokens.sign(ben);

    for (let i = 1; i <= 10; i += 1) {
      const response = await request(app)
        .post('/v1/holds')
        .set('Authorization', `Bearer ${adaToken}`)
        .set('Idempotency-Key', `hold-key-${i}`)
        .send(holdBody);
      expect(response.status).toBe(201);
    }

    const eleventh = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'hold-key-11')
      .send(holdBody);

    expect(eleventh.status).toBe(429);
    expect(eleventh.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(eleventh.headers['retry-after']).toBeDefined();
    expect(eleventh.body).toMatchObject({
      status: 429,
      title: 'Too Many Requests',
      code: 'rate_limited',
    });
    expect(createHold).toHaveBeenCalledTimes(10);

    // Another caller has their own bucket.
    const benResponse = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${benToken}`)
      .set('Idempotency-Key', 'ben-key-1')
      .send(holdBody);
    expect(benResponse.status).toBe(201);
    expect(createHold).toHaveBeenCalledTimes(11);

    // Once the 60-second window passes, Ada can place holds again.
    now += 60_001;
    const afterWindow = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'hold-key-12')
      .send(holdBody);
    expect(afterWindow.status).toBe(201);
    expect(createHold).toHaveBeenCalledTimes(12);
  });

  it('rate limits public practitioners and availability endpoints per IP', async () => {
    const discovery = new DiscoveryService({
      listPractitioners: async () => [
        { id: practitionerId, name: 'Dr. Lin', clinicId },
      ],
      listSlots: async () => [],
    });
    const app = createApp({
      discovery,
      discoveryRateLimit: new RateLimiter({ limit: 2 }),
    });

    const first = await request(app)
      .get('/v1/practitioners')
      .query({ clinicId, serviceId });
    expect(first.status).toBe(200);

    const second = await request(app).get('/v1/availability').query({
      practitionerId,
      serviceId,
      from: '2026-01-12T14:00:00.000Z',
      to: '2026-01-13T14:00:00.000Z',
    });
    expect(second.status).toBe(200);

    const third = await request(app)
      .get('/v1/practitioners')
      .query({ clinicId, serviceId });
    expect(third.status).toBe(429);
    expect(third.headers['content-type']).toContain('application/problem+json');
    expect(third.body.code).toBe('rate_limited');
  });

  it('lets staff turn the limit off so a burst of holds is not 429', async () => {
    const tokens = new Hs256Tokens('test-secret-that-is-32-chars-long');
    const rateLimitSwitch = new RateLimitSwitch(true);
    const createHold = vi.fn((_req, res) => {
      res.status(201).json({ id: 'hold-ok' });
    });
    const app = createApp({
      tokens,
      createHold,
      holdRateLimit: new RateLimiter({ limit: 1 }),
      rateLimitSwitch,
    });
    const adaToken = tokens.sign(ada);
    const staffToken = tokens.sign(staff);

    const blocked = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'limit-on-1')
      .send(holdBody);
    expect(blocked.status).toBe(201);
    const limited = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'limit-on-2')
      .send(holdBody);
    expect(limited.status).toBe(429);

    const patientToggle = await request(app)
      .post('/demo/rate-limit')
      .set('Authorization', `Bearer ${adaToken}`)
      .send({ enabled: false });
    expect(patientToggle.status).toBe(404);
    expect(patientToggle.body.code).toBe('not_found');

    const turnedOff = await request(app)
      .post('/demo/rate-limit')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ enabled: false });
    expect(turnedOff.status).toBe(200);
    expect(turnedOff.body).toEqual({ enabled: false });

    const duringRace = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${adaToken}`)
      .set('Idempotency-Key', 'limit-off-1')
      .send(holdBody);
    expect(duringRace.status).toBe(201);
    expect(createHold).toHaveBeenCalledTimes(2);
  });
});
