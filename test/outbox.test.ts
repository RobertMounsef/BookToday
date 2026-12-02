import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { AppointmentsService } from '../src/domain/appointments';
import type { BookingSession } from '../src/domain/appointments';
import { cancelInTransaction } from '../src/data/pgAppointmentRepository';
import { CLAIM_NOTIFICATIONS_SQL } from '../src/data/pgNotificationRepository';
import {
  confirmationDraft,
  notificationParameters,
  type ClaimedNotification,
  type NotificationDraft,
} from '../src/domain/outbox';
import { runWorker, type ClaimBatch } from '../src/domain/workerLoop';

const appointmentId = '70000000-0000-4000-8000-000000000001';
const actor = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
};

function claimed(id: string): ClaimedNotification {
  return {
    id,
    appointmentId,
    channel: 'email',
    payload: { kind: 'confirmation', appointmentId },
    attemptCount: 0,
    correlationId: '80000000-0000-4000-8000-000000000001',
  };
}

class SkippingClaim {
  private locked = new Set<string>();

  constructor(private readonly pending: ClaimedNotification[]) {}

  async claim(): Promise<ClaimedNotification[]> {
    const chosen = this.pending
      .filter((row) => !this.locked.has(row.id))
      .slice(0, 20);
    for (const row of chosen) {
      this.locked.add(row.id);
    }
    await Promise.resolve();
    return chosen;
  }
}

describe('notification outbox', () => {
  it('keeps a confirmation inside the booking transaction', async () => {
    const saved: NotificationDraft[] = [];
    let open = false;
    const provider = vi.fn();
    const bookings = {
      async book<T>(run: (session: BookingSession) => Promise<T>): Promise<T> {
        open = true;
        const staged: NotificationDraft[] = [];
        const result = await run({
          lockIdempotency: async () => undefined,
          readIdempotency: async () => null,
          lockSlot: async () => ({
            id: '60000000-0000-4000-8000-000000000001',
            practitionerId: '30000000-0000-4000-8000-000000000001',
            startsAt: new Date('2026-01-12T14:00:00.000Z'),
            endsAt: new Date('2026-01-12T14:30:00.000Z'),
            state: 'held',
            serviceId: '20000000-0000-4000-8000-000000000001',
            heldByUserId: actor.id,
            holdExpiresAt: new Date('2026-01-12T16:00:00.000Z'),
          }),
          writeHold: async () => undefined,
          saveIdempotency: async () => null,
          insertAppointment: async () => ({ id: appointmentId, version: 0 }),
          markSlotBooked: async () => undefined,
          insertNotification: async (draft) => {
            expect(open).toBe(true);
            staged.push(draft);
          },
        });
        saved.push(...staged);
        open = false;
        return result;
      },
    };
    const decision = await new AppointmentsService(
      bookings,
      () => new Date('2026-01-12T15:00:00.000Z'),
    ).confirm(actor, '60000000-0000-4000-8000-000000000001', 'confirm-key');
    expect(decision.replayed).toBe(false);
    expect(open).toBe(false);
    expect(saved.map((row) => row.payload.kind)).toEqual([
      'confirmation',
      'reminder',
    ]);
    expect(saved[0]?.payload).not.toHaveProperty('password');
    expect(provider).not.toHaveBeenCalled();
  });

  it('drops the notification when the booking transaction rolls back', async () => {
    const saved: NotificationDraft[] = [];
    const bookings = {
      async book<T>(run: (session: BookingSession) => Promise<T>): Promise<T> {
        const staged: NotificationDraft[] = [];
        try {
          return await run({
            lockIdempotency: async () => undefined,
            readIdempotency: async () => null,
            lockSlot: async () => ({
              id: '60000000-0000-4000-8000-000000000001',
              practitionerId: '30000000-0000-4000-8000-000000000001',
              startsAt: new Date('2026-01-12T14:00:00.000Z'),
              endsAt: new Date('2026-01-12T14:30:00.000Z'),
              state: 'held',
              serviceId: '20000000-0000-4000-8000-000000000001',
              heldByUserId: actor.id,
              holdExpiresAt: new Date('2026-01-12T16:00:00.000Z'),
            }),
            writeHold: async () => undefined,
            saveIdempotency: async () => null,
            insertAppointment: async () => ({ id: appointmentId, version: 0 }),
            markSlotBooked: async () => undefined,
            insertNotification: async (draft) => {
              staged.push(draft);
              throw new Error('disk full');
            },
          });
        } catch (error) {
          staged.splice(0, staged.length);
          throw error;
        } finally {
          saved.push(...staged);
        }
      },
    };
    await expect(
      new AppointmentsService(
        bookings,
        () => new Date('2026-01-12T15:00:00.000Z'),
      ).confirm(actor, '60000000-0000-4000-8000-000000000001', 'confirm-key'),
    ).rejects.toThrow('disk full');
    expect(saved).toHaveLength(0);
  });

  it('writes a cancellation in the same transaction and skips it when the version is stale', async () => {
    const calls: string[] = [];
    const client = {
      async query(sql: string) {
        calls.push(sql);
        if (sql.includes('UPDATE appointments')) {
          return { rows: [{ id: appointmentId, time_slot_id: 'slot-1' }] };
        }
        if (sql.startsWith('SELECT appointment.id')) {
          return {
            rows: [
              {
                id: appointmentId,
                patient_id: actor.id,
                practitioner_id: '30000000-0000-4000-8000-000000000001',
                service_id: '20000000-0000-4000-8000-000000000001',
                clinic_id: actor.clinicId,
                starts_at: new Date('2026-01-12T14:00:00.000Z'),
                ends_at: new Date('2026-01-12T14:30:00.000Z'),
                state: 'cancelled',
                version: 2,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    await cancelInTransaction(client as unknown as import('pg').Client, {
      id: appointmentId,
      version: 1,
      notification: confirmationDraft({
        id: appointmentId,
        startsAt: new Date('2026-01-12T14:00:00.000Z'),
      }),
    });
    const insertAt = calls.findIndex((sql) =>
      sql.includes('INSERT INTO notifications'),
    );
    const commitAt = calls.lastIndexOf('COMMIT');
    expect(calls[0]).toBe('BEGIN');
    expect(insertAt).toBeGreaterThan(0);
    expect(commitAt).toBeGreaterThan(insertAt);

    const stale: string[] = [];
    await cancelInTransaction(
      {
        async query(sql: string) {
          stale.push(sql);
          return { rows: [] };
        },
      } as unknown as import('pg').Client,
      {
        id: appointmentId,
        version: 1,
        notification: confirmationDraft({
          id: appointmentId,
          startsAt: new Date('2026-01-12T14:00:00.000Z'),
        }),
      },
    );
    expect(stale.some((sql) => sql.includes('INSERT INTO notifications'))).toBe(
      false,
    );
  });

  it('claims pending rows with a locked limit of 20', () => {
    expect(CLAIM_NOTIFICATIONS_SQL).toContain('FOR UPDATE SKIP LOCKED');
    expect(CLAIM_NOTIFICATIONS_SQL).toContain('LIMIT 20');
    expect(CLAIM_NOTIFICATIONS_SQL).not.toContain('$');
  });

  it('gives two workers different rows', async () => {
    const queue = new SkippingClaim([
      claimed('80000000-0000-4000-8000-000000000011'),
      claimed('80000000-0000-4000-8000-000000000012'),
    ]);
    const [first, second] = await Promise.all([queue.claim(), queue.claim()]);
    const ids = [...first, ...second].map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(2);
  });

  it('lets the worker deliver with a fake provider after the response', async () => {
    const sent: string[] = [];
    let polls = 0;
    const batch = (rows: ClaimedNotification[]): ClaimBatch => ({
      rows,
      finish: async () => undefined,
      abort: async () => undefined,
    });
    await runWorker({
      claim: async () => {
        polls += 1;
        return polls === 1
          ? batch([claimed('80000000-0000-4000-8000-000000000021')])
          : batch([]);
      },
      provider: {
        async send(notification) {
          sent.push(notification.id);
        },
      },
      sleep: async () => undefined,
      shouldStop: () => polls >= 2,
    });
    expect(sent).toEqual(['80000000-0000-4000-8000-000000000021']);
  });

  it('does not call the provider from the booking service', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'src/domain/appointments.ts'),
      'utf8',
    );
    expect(source).not.toContain('fetch(');
    expect(source).not.toContain('provider.send');
    const compose = readFileSync(
      path.join(process.cwd(), 'docker-compose.yml'),
      'utf8',
    );
    expect(compose).toContain('dist/worker.js');
  });

  it('stores a payload with no password', () => {
    const draft = confirmationDraft({
      id: appointmentId,
      startsAt: new Date('2026-01-12T14:00:00.000Z'),
    });
    draft.payload.password = 'demo-patient';
    const stored = notificationParameters(draft);
    expect(stored.payload).not.toContain('demo-patient');
    expect(stored.payload).not.toContain('password');
  });
});
