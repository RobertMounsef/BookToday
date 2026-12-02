import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  LOCK_SLOTS_ORDERED_SQL,
  RESCHEDULE_APPOINTMENT_SQL,
} from '../src/data/pgNaiveHoldRepository';
import {
  AppointmentsService,
  recordCancellationNotice,
  recordConfirmationNotification,
  type Appointment,
  type AppointmentRecords,
  type ConfirmRepository,
} from '../src/domain/appointments';
import type { HoldSlot } from '../src/domain/naiveHolds';
import type { NotificationDraft } from '../src/domain/outbox';
import type { StoredIdempotency } from '../src/domain/protectedHolds';
import {
  orderedSlotIds,
  type LockedAppointment,
  type RescheduleRepository,
  type RescheduleSession,
} from '../src/domain/reschedule';
import type { Schedule } from '../src/domain/scheduleRules';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const clinicId = '10000000-0000-4000-8000-000000000001';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const appointmentId = '70000000-0000-4000-8000-000000000001';
const slotOldId = '50000000-0000-4000-8000-000000000020';
const slotNewId = '50000000-0000-4000-8000-000000000010';
const slotTakenId = '50000000-0000-4000-8000-000000000030';

const ada = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId,
};
const ben = {
  id: '40000000-0000-4000-8000-000000000003',
  role: 'patient' as const,
  clinicId,
};
const otherClinicStaff = {
  id: '40000000-0000-4000-8000-000000000099',
  role: 'staff' as const,
  clinicId: '10000000-0000-4000-8000-000000000099',
};

const monday0900 = new Date('2026-01-12T14:00:00.000Z'); // 09:00 America/Toronto
const monday0930 = new Date('2026-01-12T14:30:00.000Z'); // 09:30 America/Toronto
const monday1000 = new Date('2026-01-12T15:00:00.000Z'); // 10:00 America/Toronto
const monday1030 = new Date('2026-01-12T15:30:00.000Z'); // 10:30 America/Toronto
const monday1100 = new Date('2026-01-12T16:00:00.000Z'); // 11:00 America/Toronto
const monday1130 = new Date('2026-01-12T16:30:00.000Z'); // 11:30 America/Toronto

const schedule: Schedule = {
  offersService: true,
  timeZone: 'America/Toronto',
  durationMinutes: 30,
  windows: [{ dayOfWeek: 1, startMinutes: 9 * 60, endMinutes: 17 * 60 }],
};

class SharedBookingStore implements AppointmentRecords, RescheduleRepository {
  slots = new Map<string, HoldSlot>();
  appointment: LockedAppointment;
  idempotency = new Map<string, StoredIdempotency>();
  outbox: NotificationDraft[] = [];
  droppedReminders: string[] = [];
  lockOrderObserved: string[][] = [];
  bothBookedObserved = false;
  writes = 0;

  private lockChain: Promise<void> = Promise.resolve();

  constructor(initial?: { oldId?: string; newId?: string }) {
    const oldId = initial?.oldId ?? slotOldId;
    const newId = initial?.newId ?? slotNewId;
    this.slots.set(oldId, {
      id: oldId,
      practitionerId,
      startsAt: monday0900,
      endsAt: monday0930,
      state: 'booked',
      serviceId,
      heldByUserId: null,
      holdExpiresAt: null,
    });
    this.slots.set(newId, {
      id: newId,
      practitionerId,
      startsAt: monday1000,
      endsAt: monday1030,
      state: 'open',
      serviceId: null,
      heldByUserId: null,
      holdExpiresAt: null,
    });
    this.slots.set(slotTakenId, {
      id: slotTakenId,
      practitionerId,
      startsAt: monday1100,
      endsAt: monday1130,
      state: 'booked',
      serviceId,
      heldByUserId: null,
      holdExpiresAt: null,
    });
    this.appointment = {
      id: appointmentId,
      timeSlotId: oldId,
      patientId: ada.id,
      practitionerId,
      serviceId,
      clinicId,
      startsAt: monday0900,
      endsAt: monday0930,
      state: 'booked',
      version: 0,
      preferredChannel: 'sms',
    };
  }

  private async serialized<T>(run: () => Promise<T>): Promise<T> {
    const previous = this.lockChain;
    let release!: () => void;
    this.lockChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await run();
    } finally {
      release();
    }
  }

  async findById(id: string): Promise<Appointment | null> {
    return id === this.appointment.id ? { ...this.appointment } : null;
  }

  async listBetween(from: Date, to: Date): Promise<Appointment[]> {
    if (this.appointment.startsAt >= from && this.appointment.startsAt < to) {
      return [{ ...this.appointment }];
    }
    return [];
  }

  async cancel(input: {
    id: string;
    version: number;
    notification: NotificationDraft;
  }): Promise<Appointment | null> {
    return this.serialized(async () => {
      // Yield a tick so concurrent reschedule/cancel calls genuinely interleave before locking.
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (
        input.id !== this.appointment.id ||
        input.version !== this.appointment.version ||
        this.appointment.state !== 'booked'
      ) {
        return null;
      }
      this.writes += 1;
      const oldSlot = this.slots.get(this.appointment.timeSlotId);
      if (oldSlot) {
        this.slots.set(oldSlot.id, {
          ...oldSlot,
          state: 'open',
          serviceId: null,
          heldByUserId: null,
          holdExpiresAt: null,
        });
      }
      this.appointment = {
        ...this.appointment,
        state: 'cancelled',
        version: this.appointment.version + 1,
      };
      this.outbox.push(input.notification);
      return { ...this.appointment };
    });
  }

  async loadSchedule(): Promise<Schedule> {
    return schedule;
  }

  async findSlot(
    targetPractitionerId: string,
    startsAt: Date,
  ): Promise<HoldSlot | null> {
    for (const slot of this.slots.values()) {
      if (
        slot.practitionerId === targetPractitionerId &&
        slot.startsAt.getTime() === startsAt.getTime()
      ) {
        return { ...slot };
      }
    }
    return null;
  }

  async reschedule<T>(
    run: (session: RescheduleSession) => Promise<T>,
  ): Promise<T> {
    return this.serialized(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const snapshotSlots = new Map(
        Array.from(this.slots.entries()).map(([k, v]) => [k, { ...v }]),
      );
      const snapshotAppointment = { ...this.appointment };
      const snapshotOutboxLen = this.outbox.length;

      const session: RescheduleSession = {
        lockIdempotency: async () => undefined,
        readIdempotency: async (claim) =>
          this.idempotency.get(claim.key) ?? null,
        saveIdempotency: async (claim, body) => {
          const existing = this.idempotency.get(claim.key);
          if (existing) {
            return existing;
          }
          this.idempotency.set(claim.key, {
            requestHash: claim.requestHash,
            body,
          });
          return null;
        },
        lockAppointment: async (id) =>
          id === this.appointment.id ? { ...this.appointment } : null,
        lockSlots: async (slotIds) => {
          this.lockOrderObserved.push([...slotIds]);
          const result = new Map<string, HoldSlot>();
          for (const id of slotIds) {
            const found = this.slots.get(id);
            if (found) {
              result.set(id, { ...found });
            }
          }
          return result;
        },
        releaseSlot: async (slotId) => {
          const found = this.slots.get(slotId);
          if (found) {
            this.slots.set(slotId, {
              ...found,
              state: 'open',
              serviceId: null,
              heldByUserId: null,
              holdExpiresAt: null,
            });
          }
        },
        bookSlot: async (slotId, svcId) => {
          const oldSlot = this.slots.get(this.appointment.timeSlotId);
          if (oldSlot && oldSlot.id !== slotId && oldSlot.state === 'booked') {
            this.bothBookedObserved = true;
          }
          const found = this.slots.get(slotId);
          if (found) {
            this.slots.set(slotId, {
              ...found,
              state: 'booked',
              serviceId: svcId,
              heldByUserId: null,
              holdExpiresAt: null,
            });
          }
        },
        moveAppointment: async (input) => {
          if (
            input.id !== this.appointment.id ||
            input.version !== this.appointment.version ||
            this.appointment.state !== 'booked'
          ) {
            return null;
          }
          const target = this.slots.get(input.newSlotId)!;
          this.writes += 1;
          this.appointment = {
            ...this.appointment,
            timeSlotId: target.id,
            startsAt: target.startsAt,
            endsAt: target.endsAt,
            version: this.appointment.version + 1,
          };
          return { version: this.appointment.version };
        },
        dropPendingReminders: async (id) => {
          this.droppedReminders.push(id);
        },
        insertNotification: async (draft) => {
          this.outbox.push(draft);
        },
      };

      try {
        return await run(session);
      } catch (error) {
        this.slots = snapshotSlots;
        this.appointment = snapshotAppointment;
        this.outbox.length = snapshotOutboxLen;
        throw error;
      }
    });
  }
}

const unusedBookings = {} as ConfirmRepository;

function makeSetup(store = new SharedBookingStore()) {
  const tokens = new Hs256Tokens('test-secret-that-is-32-chars-long');
  const service = new AppointmentsService(
    unusedBookings,
    () => new Date('2026-01-11T12:00:00.000Z'),
    recordConfirmationNotification,
    store,
    recordCancellationNotice,
    24 * 60 * 60 * 1000,
    undefined,
    store,
  );
  const app = createApp({ tokens, appointments: service });
  return { store, tokens, service, app };
}

describe('appointment reschedule', () => {
  it('moves the appointment atomically, locks slots in sorted order, and preserves preferredChannel', async () => {
    const { store, app, tokens } = makeSetup();
    const bearer = `Bearer ${tokens.sign(ada)}`;

    const response = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', bearer)
      .set('Idempotency-Key', 'reschedule-1')
      .send({ startsAt: monday1000.toISOString(), version: 0 });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: appointmentId,
      startsAt: monday1000.toISOString(),
      endsAt: monday1030.toISOString(),
      state: 'booked',
      version: 1,
      preferredChannel: 'sms',
    });

    // Old slot was released before new slot was booked, and slots were locked in sorted order.
    expect(store.bothBookedObserved).toBe(false);
    expect(store.slots.get(slotOldId)?.state).toBe('open');
    expect(store.slots.get(slotNewId)?.state).toBe('booked');
    expect(store.lockOrderObserved[0]).toEqual([slotNewId, slotOldId]);
    expect(orderedSlotIds(slotOldId, slotNewId)).toEqual([
      slotNewId,
      slotOldId,
    ]);
    expect(store.droppedReminders).toEqual([appointmentId]);
    expect(store.outbox.map((n) => n.channel)).toEqual(['sms', 'sms']);

    // Idempotent replay returns 200 with the same rescheduled appointment even though version is now 1.
    const replay = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', bearer)
      .set('Idempotency-Key', 'reschedule-1')
      .send({ startsAt: monday1000.toISOString(), version: 0 });
    expect(replay.status).toBe(200);
    expect(replay.body.version).toBe(1);

    // Same key with a different body is 422 idempotency_key_reuse.
    const reuse = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', bearer)
      .set('Idempotency-Key', 'reschedule-1')
      .send({ startsAt: monday1100.toISOString(), version: 0 });
    expect(reuse.status).toBe(422);
    expect(reuse.body.code).toBe('idempotency_key_reuse');
  });

  it('calls assertCanAct in the domain service and returns 404 for foreign callers before any write', async () => {
    const { store, app, tokens } = makeSetup();

    const otherPatient = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${tokens.sign(ben)}`)
      .set('Idempotency-Key', 'foreign-1')
      .send({ startsAt: monday1000.toISOString(), version: 0 });
    expect(otherPatient.status).toBe(404);
    expect(otherPatient.body.code).toBe('not_found');

    const otherClinic = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${tokens.sign(otherClinicStaff)}`)
      .set('Idempotency-Key', 'foreign-2')
      .send({ startsAt: monday1000.toISOString(), version: 0 });
    expect(otherClinic.status).toBe(404);
    expect(otherClinic.body.code).toBe('not_found');
    expect(store.writes).toBe(0);
  });

  it('returns 409 stale_appointment for a wrong version and leaves slots untouched', async () => {
    const { store, app, tokens } = makeSetup();
    store.appointment.version = 2;

    const response = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${tokens.sign(ada)}`)
      .set('Idempotency-Key', 'stale-1')
      .send({ startsAt: monday1000.toISOString(), version: 1 });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('stale_appointment');
    expect(store.slots.get(slotOldId)?.state).toBe('booked');
    expect(store.slots.get(slotNewId)?.state).toBe('open');
  });

  it('enforces working hours, boundaries, and slot availability just like a hold', async () => {
    const { app, tokens } = makeSetup();
    const bearer = `Bearer ${tokens.sign(ada)}`;

    const offHours = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', bearer)
      .set('Idempotency-Key', 'rule-off-hours')
      .send({ startsAt: '2026-01-12T23:00:00.000Z', version: 0 });
    expect(offHours.status).toBe(422);
    expect(offHours.body.code).toBe('outside_working_hours');

    const offBoundary = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', bearer)
      .set('Idempotency-Key', 'rule-boundary')
      .send({ startsAt: '2026-01-12T15:15:00.000Z', version: 0 });
    expect(offBoundary.status).toBe(422);
    expect(offBoundary.body.code).toBe('start_not_on_boundary');

    const taken = await request(app)
      .post(`/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', bearer)
      .set('Idempotency-Key', 'rule-taken')
      .send({ startsAt: monday1100.toISOString(), version: 0 });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('slot_unavailable');
  });

  it('races reschedule against cancel so one gets 409 and a cancelled appointment never reappears', async () => {
    // Launch cancel and reschedule together with the same version 0.
    const cancelFirst = makeSetup();
    const [cancelOutcome, rescheduleOutcome] = await Promise.allSettled([
      cancelFirst.service.cancel(ada, appointmentId, 0),
      cancelFirst.service.reschedule(ada, appointmentId, {
        startsAt: monday1000,
        version: 0,
        idempotencyKey: 'race-cancel-first',
      }),
    ]);

    expect(cancelOutcome.status).toBe('fulfilled');
    expect(rescheduleOutcome.status).toBe('rejected');
    if (rescheduleOutcome.status === 'rejected') {
      expect(rescheduleOutcome.reason).toMatchObject({
        code: 'stale_appointment',
      });
    }
    expect(cancelFirst.store.appointment.state).toBe('cancelled');
    expect(cancelFirst.store.slots.get(slotOldId)?.state).toBe('open');
    expect(cancelFirst.store.slots.get(slotNewId)?.state).toBe('open');

    // Now let reschedule enter the transaction first while cancel arrives concurrently with version 0.
    const rescheduleFirst = makeSetup();
    const movePromise = rescheduleFirst.service.reschedule(ada, appointmentId, {
      startsAt: monday1000,
      version: 0,
      idempotencyKey: 'race-move-first',
    });
    await new Promise((resolve) => setTimeout(resolve, 2));
    const stopPromise = rescheduleFirst.service.cancel(ada, appointmentId, 0);
    const [moveOutcome, stopOutcome] = await Promise.allSettled([
      movePromise,
      stopPromise,
    ]);

    expect(moveOutcome.status).toBe('fulfilled');
    expect(stopOutcome.status).toBe('rejected');
    if (stopOutcome.status === 'rejected') {
      expect(stopOutcome.reason).toMatchObject({
        code: 'stale_appointment',
      });
    }
    expect(rescheduleFirst.store.appointment.state).toBe('booked');
    expect(rescheduleFirst.store.slots.get(slotOldId)?.state).toBe('open');
    expect(rescheduleFirst.store.slots.get(slotNewId)?.state).toBe('booked');
  });

  it('locks slots in id order in SQL and guards the appointment update with version and state', () => {
    expect(LOCK_SLOTS_ORDERED_SQL).toContain('ORDER BY id');
    expect(LOCK_SLOTS_ORDERED_SQL).toContain('FOR UPDATE');
    expect(RESCHEDULE_APPOINTMENT_SQL).toContain(
      "WHERE id = $1 AND version = $2 AND state = 'booked'",
    );

    const webApp = readFileSync(
      path.resolve(process.cwd(), 'web/src/App.tsx'),
      'utf8',
    );
    expect(webApp).toContain('/reschedule');
  });
});
