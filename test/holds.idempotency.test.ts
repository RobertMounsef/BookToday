import 'dotenv/config';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PgNaiveHoldRepository } from '../src/data/pgNaiveHoldRepository';
import { DomainError } from '../src/domain/errors';
import { HoldsService } from '../src/domain/holds';
import type { HoldDecision } from '../src/domain/protectedHolds';

const databaseUrl = process.env.DATABASE_URL ?? '';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const actor = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
};
const firstSlot = {
  id: '61000000-0000-4000-8000-000000000014',
  startsAt: new Date('2027-01-04T15:00:00.000Z'),
  endsAt: new Date('2027-01-04T15:30:00.000Z'),
};
const secondSlot = {
  id: '61000000-0000-4000-8000-000000000015',
  startsAt: new Date('2027-01-04T16:00:00.000Z'),
  endsAt: new Date('2027-01-04T16:30:00.000Z'),
};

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

async function openSlot(slot: {
  id: string;
  startsAt: Date;
  endsAt: Date;
}): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `DELETE FROM idempotency_keys
       WHERE subject = $1
         AND idempotency_key IN ('db-same-body', 'db-different-body')`,
      [actor.id],
    );
    await client.query(
      `DELETE FROM time_slots
       WHERE id = $1 OR (practitioner_id = $2 AND starts_at = $3)`,
      [slot.id, practitionerId, slot.startsAt],
    );
    await client.query(
      `INSERT INTO time_slots (id, practitioner_id, starts_at, ends_at, state)
       VALUES ($1, $2, $3, $4, 'open')`,
      [slot.id, practitionerId, slot.startsAt, slot.endsAt],
    );
  });
}

describe('postgres idempotency races', () => {
  afterAll(async () => {
    await withClient(async (client) => {
      await client.query(
        `DELETE FROM idempotency_keys
         WHERE subject = $1
           AND idempotency_key IN ('db-same-body', 'db-different-body')`,
        [actor.id],
      );
      await client.query('DELETE FROM time_slots WHERE id = ANY($1::uuid[])', [
        [firstSlot.id, secondSlot.id],
      ]);
    });
  });

  it('replays two simultaneous holds that share a key and a body', async () => {
    await openSlot(firstSlot);
    const holds = new HoldsService(
      new PgNaiveHoldRepository(databaseUrl),
      'protected',
    );
    const request = {
      practitionerId,
      serviceId,
      startsAt: firstSlot.startsAt,
    };
    const settled = await Promise.all([
      holds.createHold(actor, request, 'db-same-body'),
      holds.createHold(actor, request, 'db-same-body'),
    ]);

    expect(settled.filter((item) => item.replayed)).toHaveLength(1);
    expect(settled.filter((item) => !item.replayed)).toHaveLength(1);
    expect(settled[0].hold.id).toBe(settled[1].hold.id);

    const stored = await withClient(async (client) => {
      const keys = await client.query(
        `SELECT count(*)::int AS count
         FROM idempotency_keys
         WHERE idempotency_key = 'db-same-body' AND subject = $1`,
        [actor.id],
      );
      const slot = await client.query<{ state: string }>(
        'SELECT state FROM time_slots WHERE id = $1',
        [firstSlot.id],
      );
      return { keys: keys.rows[0].count as number, state: slot.rows[0].state };
    });
    expect(stored.keys).toBe(1);
    expect(stored.state).toBe('held');
  });

  it('returns reuse when two different bodies share a key at the same time', async () => {
    await openSlot(firstSlot);
    await openSlot(secondSlot);
    const holds = new HoldsService(
      new PgNaiveHoldRepository(databaseUrl),
      'protected',
    );
    const settled = await Promise.allSettled([
      holds.createHold(
        actor,
        { practitionerId, serviceId, startsAt: firstSlot.startsAt },
        'db-different-body',
      ),
      holds.createHold(
        actor,
        { practitionerId, serviceId, startsAt: secondSlot.startsAt },
        'db-different-body',
      ),
    ]);

    const won = settled.filter(
      (item): item is PromiseFulfilledResult<HoldDecision> =>
        item.status === 'fulfilled',
    );
    const lost = settled.filter((item) => item.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(won[0].value.replayed).toBe(false);
    expect(lost).toHaveLength(1);
    const reason = (lost[0] as PromiseRejectedResult).reason as DomainError;
    expect(reason).toBeInstanceOf(DomainError);
    expect(reason.code).toBe('idempotency_key_reuse');
  });
});
