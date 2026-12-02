import 'dotenv/config';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AppointmentsService,
  type BookingSession,
  type ConfirmRepository,
} from '../src/domain/appointments';
import { HoldsService } from '../src/domain/holds';
import { PgNaiveHoldRepository } from '../src/data/pgNaiveHoldRepository';
import { runPendingMigrations } from '../src/data/migrate';

const databaseUrl = process.env.DATABASE_URL ?? '';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const actor = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
};
const other = {
  ...actor,
  id: '40000000-0000-4000-8000-000000000003',
};
const liveSlot = {
  id: '61000000-0000-4000-8000-000000000016',
  startsAt: new Date('2027-01-04T18:00:00.000Z'),
  endsAt: new Date('2027-01-04T18:30:00.000Z'),
};
const expiringSlot = {
  id: '61000000-0000-4000-8000-000000000017',
  startsAt: new Date('2027-01-04T18:30:00.000Z'),
  endsAt: new Date('2027-01-04T19:00:00.000Z'),
};
const slotIds = [liveSlot.id, expiringSlot.id];

async function withClient<T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function resetSlot(
  slot: { id: string; startsAt: Date; endsAt: Date },
  holdExpiresAt: Date,
): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `DELETE FROM notifications
       WHERE appointment_id IN (
         SELECT id FROM appointments WHERE time_slot_id = $1
       )`,
      [slot.id],
    );
    await client.query('DELETE FROM appointments WHERE time_slot_id = $1', [
      slot.id,
    ]);
    await client.query(
      `DELETE FROM idempotency_keys
       WHERE subject = $1
         AND idempotency_key IN ('db-confirm-same', 'db-confirm-expire')`,
      [actor.id],
    );
    await client.query(
      `DELETE FROM time_slots
       WHERE id = $1 OR (practitioner_id = $2 AND starts_at = $3)`,
      [slot.id, practitionerId, slot.startsAt],
    );
    await client.query(
      `INSERT INTO time_slots (
         id, practitioner_id, service_id, held_by_user_id,
         starts_at, ends_at, state, hold_expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, 'held', $7)`,
      [
        slot.id,
        practitionerId,
        serviceId,
        actor.id,
        slot.startsAt,
        slot.endsAt,
        holdExpiresAt,
      ],
    );
  });
}

describe('postgres confirm', () => {
  beforeAll(async () => {
    await runPendingMigrations(databaseUrl);
  }, 20000);

  afterAll(async () => {
    await withClient(async (client) => {
      await client.query(
        `DELETE FROM notifications
         WHERE appointment_id IN (
           SELECT id FROM appointments WHERE time_slot_id = ANY($1::uuid[])
         )`,
        [slotIds],
      );
      await client.query(
        'DELETE FROM appointments WHERE time_slot_id = ANY($1::uuid[])',
        [slotIds],
      );
      await client.query(
        `DELETE FROM idempotency_keys
         WHERE idempotency_key IN (
           'db-confirm-same', 'db-confirm-expire', 'db-confirm-take'
         )`,
      );
      await client.query('DELETE FROM time_slots WHERE id = ANY($1::uuid[])', [
        slotIds,
      ]);
    });
  });

  it('replays two simultaneous confirms of the same hold', async () => {
    await resetSlot(liveSlot, new Date(Date.now() + 10 * 60_000));
    const bookings = new AppointmentsService(
      new PgNaiveHoldRepository(databaseUrl),
    );
    const settled = await Promise.all([
      bookings.confirm(actor, liveSlot.id, 'db-confirm-same'),
      bookings.confirm(actor, liveSlot.id, 'db-confirm-same'),
    ]);

    expect(settled.filter((item) => item.replayed)).toHaveLength(1);
    expect(settled.filter((item) => !item.replayed)).toHaveLength(1);
    expect(settled[0].appointment.id).toBe(settled[1].appointment.id);
    expect(settled[0].appointment.serviceId).toBe(serviceId);

    const count = await withClient(async (client) => {
      const rows = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM appointments
         WHERE time_slot_id = $1 AND state = 'booked'`,
        [liveSlot.id],
      );
      return Number(rows.rows[0].count);
    });
    expect(count).toBe(1);
  });

  it('lets the hold expire during confirm and then lets someone else take it', async () => {
    await resetSlot(expiringSlot, new Date(Date.now() + 200));
    const inner = new PgNaiveHoldRepository(databaseUrl);
    const pausing: ConfirmRepository = {
      book: (run) =>
        inner.book(async (session) => {
          const lockSlot = session.lockSlot.bind(session);
          const paused: BookingSession = {
            ...session,
            lockSlot: async (id) => {
              const row = await lockSlot(id);
              await new Promise((resolve) => setTimeout(resolve, 400));
              return row;
            },
          };
          return run(paused);
        }),
    };
    await expect(
      new AppointmentsService(pausing, () => new Date()).confirm(
        actor,
        expiringSlot.id,
        'db-confirm-expire',
      ),
    ).rejects.toMatchObject({ code: 'slot_unavailable' });

    const booked = await withClient(async (client) => {
      const rows = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM appointments WHERE time_slot_id = $1',
        [expiringSlot.id],
      );
      return Number(rows.rows[0].count);
    });
    expect(booked).toBe(0);

    const taken = await new HoldsService(inner, 'protected').createHold(
      other,
      {
        practitionerId,
        serviceId,
        startsAt: expiringSlot.startsAt,
      },
      'db-confirm-take',
    );
    expect(taken.hold.id).toBe(expiringSlot.id);
    expect(taken.hold.state).toBe('held');
  });
});
