import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  AppointmentsService,
  type BookingSession,
  type ConfirmRepository,
} from '../src/domain/appointments';
import { AuthService } from '../src/domain/auth';
import {
  createLogger,
  formatLogLine,
  isCorrelationUuid,
} from '../src/domain/logger';
import type {
  ClaimedNotification,
  NotificationDraft,
} from '../src/domain/outbox';
import { hashPassword } from '../src/domain/password';
import { Hs256Tokens } from '../src/domain/tokens';
import { runWorker } from '../src/domain/workerLoop';
import { createApp } from '../src/interface/app';

const clinicId = '10000000-0000-4000-8000-000000000001';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const holdId = '50000000-0000-4000-8000-000000000001';
const appointmentId = '70000000-0000-4000-8000-000000000001';
const jwtSecret = 'super-secret-jwt-signing-value-for-test-only';

const ada = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId,
};

describe('structured JSON logs and correlation ids', () => {
  it('traces a request correlationId into problem+json, outbox rows, and worker delivery logs', async () => {
    const lines: string[] = [];
    const logger = createLogger(
      (line) => lines.push(line),
      (line) => lines.push(line),
    );
    const outbox: NotificationDraft[] = [];

    const bookings: ConfirmRepository = {
      async book(run) {
        const session: BookingSession = {
          async lockSlot() {
            return {
              id: holdId,
              practitionerId,
              startsAt: new Date('2026-01-14T14:00:00.000Z'),
              endsAt: new Date('2026-01-14T14:30:00.000Z'),
              state: 'held',
              serviceId,
              holdExpiresAt: new Date('2026-01-12T15:00:00.000Z'),
              heldByUserId: ada.id,
            };
          },
          async updateSlotHold() {
            return undefined;
          },
          async lockIdempotency() {
            return undefined;
          },
          async readIdempotency() {
            return null;
          },
          async saveIdempotency() {
            return null;
          },
          async insertAppointment() {
            return { id: appointmentId, version: 0 };
          },
          async markSlotBooked() {
            return undefined;
          },
          async insertNotification(draft) {
            outbox.push(draft);
          },
        };
        return run(session);
      },
    };

    const tokens = new Hs256Tokens(jwtSecret);
    const bearer = tokens.sign(ada);
    const app = createApp({
      tokens,
      logger,
      appointments: new AppointmentsService(
        bookings,
        () => new Date('2026-01-12T14:00:00.000Z'),
      ),
    });

    const confirmResponse = await request(app)
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Idempotency-Key', 'confirm-trace-1')
      .send({ holdId });

    expect(confirmResponse.status).toBe(201);
    const correlationId = String(confirmResponse.headers['x-correlation-id']);
    expect(isCorrelationUuid(correlationId)).toBe(true);

    // Both confirmation and reminder outbox rows carry the request's correlationId.
    expect(outbox).toHaveLength(2);
    expect(outbox[0]?.correlationId).toBe(correlationId);
    expect(outbox[1]?.correlationId).toBe(correlationId);

    // Worker delivers the notification and logs the same correlationId in single-line JSON.
    const claimed: ClaimedNotification = {
      id: '80000000-0000-4000-8000-000000000010',
      appointmentId,
      channel: outbox[0]!.channel,
      payload: outbox[0]!.payload,
      attemptCount: 0,
      correlationId: outbox[0]!.correlationId,
    };
    let polled = false;
    await runWorker({
      claim: async () => {
        polled = true;
        return {
          rows: [claimed],
          finish: async () => undefined,
          abort: async () => undefined,
        };
      },
      provider: { send: async () => undefined },
      sleep: async () => undefined,
      shouldStop: () => polled,
      logger,
    });

    // Also verify problem+json returns the exact same correlationId as the request header/log.
    const incomingCorrelation = '550e8400-e29b-41d4-a716-446655440000';
    const errorResponse = await request(app)
      .get('/v1/does-not-exist')
      .set('X-Correlation-Id', incomingCorrelation);
    expect(errorResponse.status).toBe(404);
    expect(errorResponse.headers['x-correlation-id']).toBe(incomingCorrelation);
    expect(errorResponse.body.correlationId).toBe(incomingCorrelation);

    // Every log line is single-line JSON, and request + delivery share correlationId.
    expect(lines.length).toBeGreaterThanOrEqual(3);
    const parsed = lines.map((line) => {
      expect(line).not.toContain('\n');
      return JSON.parse(line) as Record<string, unknown>;
    });
    const httpLog = parsed.find(
      (entry) =>
        entry.event === 'http_request' && entry.path === '/v1/appointments',
    );
    const sentLog = parsed.find((entry) => entry.event === 'notification_sent');
    expect(httpLog?.correlationId).toBe(correlationId);
    expect(sentLog?.correlationId).toBe(correlationId);
    expect(sentLog?.appointmentId).toBe(appointmentId);
  });

  it('never writes passwords, JWT secrets, or Authorization headers to logs', async () => {
    const lines: string[] = [];
    const logger = createLogger(
      (line) => lines.push(line),
      (line) => lines.push(line),
    );
    const secretPassword = 'very-secret-login-password-123';
    const passwordHash = await hashPassword(secretPassword);
    const tokens = new Hs256Tokens(jwtSecret);
    const bearer = tokens.sign(ada);
    const app = createApp({
      tokens,
      logger,
      auth: new AuthService(
        {
          findByEmail: async () => ({
            id: ada.id,
            email: 'ada@booktoday.local',
            role: 'patient',
            clinicId,
            passwordHash,
          }),
        },
        tokens,
      ),
    });

    const loginResponse = await request(app)
      .post('/v1/auth/token')
      .send({ email: 'ada@booktoday.local', password: secretPassword });
    expect(loginResponse.status).toBe(200);

    await request(app)
      .get('/v1/does-not-exist')
      .set('Authorization', `Bearer ${bearer}`);

    const sanitizedLine = formatLogLine('info', 'redaction_check', {
      password: secretPassword,
      authorization: `Bearer ${bearer}`,
      jwtSecret,
      token: bearer,
      note: `Authorization: Bearer ${bearer}\npostgres://user:pass@db:5432/booktoday`,
    });
    lines.push(sanitizedLine);

    const allLogs = lines.join('\n');
    expect(allLogs).not.toContain(secretPassword);
    expect(allLogs).not.toContain(jwtSecret);
    expect(allLogs).not.toContain(bearer);
    expect(allLogs).not.toContain('postgres://user:pass');
  });
});
