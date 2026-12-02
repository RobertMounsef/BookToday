import 'dotenv/config';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PgNotificationRepository } from '../src/data/pgNotificationRepository';
import type { ClaimBatch } from '../src/domain/workerLoop';

const databaseUrl = process.env.DATABASE_URL ?? '';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const patientId = '40000000-0000-4000-8000-000000000002';
const slotId = '61000000-0000-4000-8000-000000000091';
const appointmentId = '70000000-0000-4000-8000-000000000091';
const startsAt = new Date('2027-06-01T14:00:00.000Z');
const endsAt = new Date('2027-06-01T14:30:00.000Z');
const notificationIds = [
  '80000000-0000-4000-8000-000000000091',
  '80000000-0000-4000-8000-000000000092',
];

async function withClient<T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function seedClaimRows(): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `DELETE FROM notifications
       WHERE id = ANY($1::uuid[]) OR appointment_id = $2`,
      [notificationIds, appointmentId],
    );
    await client.query(
      'DELETE FROM appointments WHERE id = $1 OR time_slot_id = $2',
      [appointmentId, slotId],
    );
    await client.query(
      `DELETE FROM time_slots
       WHERE id = $1 OR (practitioner_id = $2 AND starts_at = $3)`,
      [slotId, practitionerId, startsAt],
    );
    await client.query(
      `INSERT INTO time_slots (
         id, practitioner_id, service_id, starts_at, ends_at, state
       )
       VALUES ($1, $2, $3, $4, $5, 'booked')`,
      [slotId, practitionerId, serviceId, startsAt, endsAt],
    );
    await client.query(
      `INSERT INTO appointments (
         id, time_slot_id, patient_id, service_id, state
       )
       VALUES ($1, $2, $3, $4, 'booked')`,
      [appointmentId, slotId, patientId, serviceId],
    );
    const scheduled = await client.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_name = 'notifications' AND column_name = 'next_attempt_at'`,
    );
    for (const id of notificationIds) {
      if (scheduled.rows.length > 0) {
        await client.query(
          `INSERT INTO notifications (
             id, appointment_id, channel, payload, status, correlation_id,
             created_at, next_attempt_at
           )
           VALUES (
             $1, $2, 'email', '{"kind":"confirmation"}'::jsonb, 'pending', $3,
             '-infinity', '-infinity'
           )`,
          [id, appointmentId, id],
        );
      } else {
        await client.query(
          `INSERT INTO notifications (
             id, appointment_id, channel, payload, status, correlation_id, created_at
           )
           VALUES (
             $1, $2, 'email', '{"kind":"confirmation"}'::jsonb, 'pending', $3,
             '-infinity'
           )`,
          [id, appointmentId, id],
        );
      }
    }
  });
}

async function removeClaimRows(): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `DELETE FROM notifications
       WHERE id = ANY($1::uuid[]) OR appointment_id = $2`,
      [notificationIds, appointmentId],
    );
    await client.query(
      'DELETE FROM appointments WHERE id = $1 OR time_slot_id = $2',
      [appointmentId, slotId],
    );
    await client.query('DELETE FROM time_slots WHERE id = $1', [slotId]);
  });
}

describe('postgres notification claim', () => {
  afterAll(async () => {
    await removeClaimRows();
  });

  it('skips rows a second worker claims while the first claim is still open', async () => {
    await seedClaimRows();
    const repository = new PgNotificationRepository(databaseUrl);
    const first = await repository.claim();
    const secondPromise = repository.claim();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let second: ClaimBatch | undefined;
    try {
      second = await Promise.race([
        secondPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('second claim waited on the first lock'));
          }, 3000);
        }),
      ]);
      const firstIds = new Set(first.rows.map((row) => row.id));
      const secondIds = second.rows.map((row) => row.id);
      for (const id of notificationIds) {
        expect(firstIds.has(id)).toBe(true);
        expect(secondIds).not.toContain(id);
      }
      expect(secondIds.filter((id) => firstIds.has(id))).toEqual([]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      await first.abort();
      const leftover = await secondPromise.catch(() => undefined);
      if (leftover) {
        await leftover.abort();
      }
    }
  }, 15000);
});
