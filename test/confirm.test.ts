import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  AppointmentsService,
  recordConfirmationNotification,
} from '../src/domain/appointments';
import { HoldsService } from '../src/domain/holds';
import type { HoldSlot } from '../src/domain/naiveHolds';
import type {
  BookingSession,
  ConfirmRepository,
} from '../src/domain/appointments';
import type {
  HoldSession,
  IdempotencyClaim,
} from '../src/domain/protectedHolds';
import type { Schedule } from '../src/domain/scheduleRules';
import type { NotificationDraft } from '../src/domain/outbox';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const now = new Date('2026-01-12T15:00:00.000Z');
const actor = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
};
const other = {
  ...actor,
  id: '40000000-0000-4000-8000-000000000003',
};
const holdId = '60000000-0000-4000-8000-000000000001';

const schedule: Schedule = {
  offersService: true,
  timeZone: 'America/Toronto',
  durationMinutes: 30,
  windows: [{ dayOfWeek: 1, startMinutes: 9 * 60, endMinutes: 12 * 60 }],
};

class BookingMemory implements ConfirmRepository {
  slot: HoldSlot = {
    id: holdId,
    practitionerId: '30000000-0000-4000-8000-000000000001',
    startsAt: new Date('2026-01-12T14:00:00.000Z'),
    endsAt: new Date('2026-01-12T14:30:00.000Z'),
    state: 'held',
    serviceId: '20000000-0000-4000-8000-000000000001',
    heldByUserId: actor.id,
    holdExpiresAt: new Date(now.getTime() + 60_000),
  };
  appointments = 0;
  saved = new Map<string, { hash: string; body: unknown }>();

  async loadSchedule(): Promise<Schedule> {
    return schedule;
  }

  async findSlot(): Promise<HoldSlot> {
    return { ...this.slot };
  }

  async writeHold(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
  }): Promise<void> {
    this.slot.state = 'held';
    this.slot.serviceId = input.serviceId;
    this.slot.heldByUserId = input.userId;
    this.slot.holdExpiresAt = input.holdExpiresAt;
  }

  async transaction<T>(run: (session: HoldSession) => Promise<T>): Promise<T> {
    return run(this.session());
  }

  notifications: NotificationDraft[] = [];

  async book<T>(run: (session: BookingSession) => Promise<T>): Promise<T> {
    const staged: NotificationDraft[] = [];
    const session = this.session();
    session.insertNotification = async (draft) => {
      staged.push(draft);
    };
    const result = await run(session);
    this.notifications.push(...staged);
    return result;
  }

  session(): BookingSession {
    return {
      lockIdempotency: async () => {},
      readIdempotency: async (claim) => this.stored(claim),
      lockSlot: async (id) => (this.slot.id === id ? { ...this.slot } : null),
      writeHold: async (input) => {
        await this.writeHold(input);
      },
      saveIdempotency: async (claim, body) => {
        const saved = this.stored(claim);
        if (saved) {
          return saved;
        }
        this.saved.set(this.identity(claim), {
          hash: claim.requestHash,
          body,
        });
        return null;
      },
      insertAppointment: async () => {
        this.appointments += 1;
        return {
          id: '70000000-0000-4000-8000-000000000001',
          version: 0,
        };
      },
      markSlotBooked: async () => {
        this.slot.state = 'booked';
        this.slot.holdExpiresAt = null;
        this.slot.heldByUserId = null;
      },
      insertNotification: async () => undefined,
    };
  }

  stored(
    claim: IdempotencyClaim,
  ): { requestHash: string; body: unknown } | null {
    const saved = this.saved.get(this.identity(claim));
    return saved ? { requestHash: saved.hash, body: saved.body } : null;
  }

  identity(claim: IdempotencyClaim): string {
    return `${claim.subject}:${claim.key}`;
  }
}

const holdRequest = {
  practitionerId: '30000000-0000-4000-8000-000000000001',
  serviceId: '20000000-0000-4000-8000-000000000001',
  startsAt: new Date('2026-01-12T14:00:00.000Z'),
};

describe('confirm a hold', () => {
  it('books a live hold and does not book an expired one another caller can take', async () => {
    const repo = new BookingMemory();
    const notify = vi.fn();
    const appointments = new AppointmentsService(repo, () => now, notify);

    const booked = await appointments.confirm(actor, holdId, 'confirm-1');
    expect(booked.replayed).toBe(false);
    expect(booked.appointment.state).toBe('booked');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(repo.appointments).toBe(1);
    expect(repo.notifications.map((row) => row.payload.kind)).toEqual([
      'confirmation',
      'reminder',
    ]);

    const replay = await appointments.confirm(actor, holdId, 'confirm-1');
    expect(replay.replayed).toBe(true);
    expect(repo.appointments).toBe(1);
    expect(repo.notifications).toHaveLength(2);
    expect(notify).toHaveBeenCalledTimes(1);

    const expired = new BookingMemory();
    expired.slot.holdExpiresAt = new Date(now.getTime() - 1000);
    await expect(
      new AppointmentsService(expired, () => now).confirm(
        actor,
        holdId,
        'confirm-expired',
      ),
    ).rejects.toMatchObject({ code: 'slot_unavailable' });
    expect(expired.appointments).toBe(0);

    const taken = await new HoldsService(
      expired,
      'protected',
      () => now,
    ).createHold(other, holdRequest, 'take-it');
    expect(taken.hold.state).toBe('held');
    expect(taken.hold.id).toBe(holdId);
  });

  it('hides another caller hold and maps an exclusion failure', async () => {
    const repo = new BookingMemory();
    repo.slot.heldByUserId = other.id;
    await expect(
      new AppointmentsService(repo, () => now).confirm(actor, holdId, 'nope'),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(repo.appointments).toBe(0);

    const exploding = new BookingMemory();
    exploding.book = async () => {
      throw Object.assign(new Error('exclusion'), { code: '23P01' });
    };
    await expect(
      new AppointmentsService(exploding, () => now).confirm(
        actor,
        holdId,
        'boom',
      ),
    ).rejects.toMatchObject({ code: 'slot_unavailable' });
  });

  it('rejects the same key with a different hold id', async () => {
    const repo = new BookingMemory();
    const appointments = new AppointmentsService(repo, () => now);
    await appointments.confirm(actor, holdId, 'same-key');
    await expect(
      appointments.confirm(
        actor,
        '60000000-0000-4000-8000-000000000002',
        'same-key',
      ),
    ).rejects.toMatchObject({ code: 'idempotency_key_reuse' });
    expect(repo.appointments).toBe(1);
  });

  it('confirms over HTTP', async () => {
    const tokens = new Hs256Tokens('local-only-demo-jwt-secret-value');
    const app = createApp({
      tokens,
      appointments: new AppointmentsService(new BookingMemory(), () => now),
    });
    const response = await request(app)
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${tokens.sign(actor)}`)
      .set('Idempotency-Key', 'http-confirm')
      .send({ holdId });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      patientId: actor.id,
      state: 'booked',
      version: 0,
    });
  });

  it('exports the notification hook without calling a provider', () => {
    expect(recordConfirmationNotification).toBeTypeOf('function');
    expect(
      recordConfirmationNotification({
        id: holdId,
        patientId: actor.id,
        practitionerId: holdRequest.practitionerId,
        serviceId: holdRequest.serviceId,
        clinicId: actor.clinicId,
        startsAt: holdRequest.startsAt,
        endsAt: new Date('2026-01-12T14:30:00.000Z'),
        state: 'booked',
        version: 0,
      }),
    ).toBeUndefined();
  });
});
