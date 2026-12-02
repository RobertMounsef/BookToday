import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  AppointmentsService,
  type Appointment,
  type AppointmentRecords,
  type BookingSession,
  type ConfirmRepository,
} from '../src/domain/appointments';
import type {
  NotificationChannel,
  NotificationDraft,
} from '../src/domain/outbox';
import type { StoredIdempotency } from '../src/domain/protectedHolds';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const clinicId = '10000000-0000-4000-8000-000000000001';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const holdId = '50000000-0000-4000-8000-000000000001';
const appointmentId = '70000000-0000-4000-8000-000000000001';

const ada = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId,
};

function setup() {
  const outbox: NotificationDraft[] = [];
  const storedKeys = new Map<string, StoredIdempotency>();
  let savedChannel: NotificationChannel | undefined;
  let storedAppointment: Appointment | null = null;
  let slotState: 'held' | 'booked' = 'held';

  const bookings: ConfirmRepository = {
    async book(run) {
      const session: BookingSession = {
        async lockSlot(id) {
          if (id !== holdId) {
            return null;
          }
          return {
            id: holdId,
            practitionerId,
            startsAt: new Date('2026-01-14T14:00:00.000Z'),
            endsAt: new Date('2026-01-14T14:30:00.000Z'),
            state: slotState,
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
        async readIdempotency(claim) {
          return storedKeys.get(claim.key) ?? null;
        },
        async saveIdempotency(claim, body) {
          const existing = storedKeys.get(claim.key);
          if (existing) {
            return existing;
          }
          storedKeys.set(claim.key, {
            requestHash: claim.requestHash,
            body,
          });
          return null;
        },
        async insertAppointment(input) {
          savedChannel = input.preferredChannel;
          storedAppointment = {
            id: appointmentId,
            patientId: input.patientId,
            practitionerId,
            serviceId: input.serviceId,
            clinicId,
            startsAt: new Date('2026-01-14T14:00:00.000Z'),
            endsAt: new Date('2026-01-14T14:30:00.000Z'),
            state: 'booked',
            version: 0,
            preferredChannel: input.preferredChannel ?? 'email',
          };
          return { id: appointmentId, version: 0 };
        },
        async markSlotBooked() {
          slotState = 'booked';
        },
        async insertNotification(draft) {
          outbox.push(draft);
        },
      };
      return run(session);
    },
  };

  const records: AppointmentRecords = {
    async findById(id) {
      return storedAppointment && storedAppointment.id === id
        ? { ...storedAppointment }
        : null;
    },
    async listBetween() {
      return storedAppointment ? [{ ...storedAppointment }] : [];
    },
    async cancel(input) {
      if (
        !storedAppointment ||
        storedAppointment.id !== input.id ||
        storedAppointment.version !== input.version
      ) {
        return null;
      }
      outbox.push(input.notification);
      storedAppointment = {
        ...storedAppointment,
        state: 'cancelled',
        version: storedAppointment.version + 1,
      };
      return { ...storedAppointment };
    },
  };

  const tokens = new Hs256Tokens('test-secret-that-is-32-chars-long');
  const app = createApp({
    tokens,
    appointments: new AppointmentsService(
      bookings,
      () => new Date('2026-01-12T14:00:00.000Z'),
      undefined,
      records,
    ),
  });

  return {
    app,
    token: tokens.sign(ada),
    outbox,
    getSavedChannel: () => savedChannel,
  };
}

describe('preferredChannel backward-compatible contract evolution', () => {
  it('accepts the old confirm shape without preferredChannel and defaults to email', async () => {
    const { app, token, outbox, getSavedChannel } = setup();

    const response = await request(app)
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'old-client-1')
      .send({ holdId });

    expect(response.status).toBe(201);
    expect(response.body.preferredChannel).toBe('email');
    expect(getSavedChannel()).toBe('email');
    expect(outbox).toHaveLength(2);
    expect(outbox[0]?.channel).toBe('email');
    expect(outbox[1]?.channel).toBe('email');
  });

  it('stores preferredChannel sms and uses it for confirmation, reminder, and cancellation notifications', async () => {
    const { app, token, outbox, getSavedChannel } = setup();

    const confirm = await request(app)
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'sms-client-1')
      .send({ holdId, preferredChannel: 'sms' });

    expect(confirm.status).toBe(201);
    expect(confirm.body.preferredChannel).toBe('sms');
    expect(getSavedChannel()).toBe('sms');
    expect(outbox.map((item) => item.channel)).toEqual(['sms', 'sms']);

    // Reusing the same key with a different channel is 422 idempotency_key_reuse.
    const reuse = await request(app)
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'sms-client-1')
      .send({ holdId, preferredChannel: 'email' });
    expect(reuse.status).toBe(422);
    expect(reuse.body.code).toBe('idempotency_key_reuse');

    // Cancelling the appointment also sends its notification over sms.
    const cancel = await request(app)
      .delete(`/v1/appointments/${appointmentId}?version=0`)
      .set('Authorization', `Bearer ${token}`);
    expect(cancel.status).toBe(200);
    expect(cancel.body.preferredChannel).toBe('sms');
    expect(outbox).toHaveLength(3);
    expect(outbox[2]?.channel).toBe('sms');
  });

  it('rejects unsupported preferredChannel values at the OpenAPI boundary', async () => {
    const { app, token } = setup();

    const response = await request(app)
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'bad-channel-1')
      .send({ holdId, preferredChannel: 'fax' });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('invalid_request');
  });

  it('adds preferred_channel with default email in migration 007 without forcing existing web clients to send it', () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), 'migrations/007_preferred_channel.sql'),
      'utf8',
    );
    expect(migration).toContain("DEFAULT 'email'");
    expect(migration).toContain("IN ('email', 'sms')");
    expect(migration).toContain('DROP COLUMN preferred_channel');

    const webApp = readFileSync(
      path.resolve(process.cwd(), 'web/src/App.tsx'),
      'utf8',
    );
    expect(webApp).toContain('JSON.stringify({ holdId: hold.id })');
  });
});
