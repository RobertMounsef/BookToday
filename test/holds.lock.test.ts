import 'dotenv/config';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PgNaiveHoldRepository } from '../src/data/pgNaiveHoldRepository';
import { DomainError } from '../src/domain/errors';
import { HoldsService } from '../src/domain/holds';

const databaseUrl = process.env.DATABASE_URL ?? '';
const practitionerId = '30000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const slotId = '61000000-0000-4000-8000-000000000013';
const startsAt = new Date('2027-01-04T14:00:00.000Z');
const endsAt = new Date('2027-01-04T14:30:00.000Z');
const actor = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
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

async function resetSlot(): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `DELETE FROM time_slots
       WHERE id = $1 OR (practitioner_id = $2 AND starts_at = $3)`,
      [slotId, practitionerId, startsAt],
    );
    await client.query(
      `INSERT INTO time_slots (id, practitioner_id, starts_at, ends_at, state)
       VALUES ($1, $2, $3, $4, 'open')`,
      [slotId, practitionerId, startsAt, endsAt],
    );
  });
}

describe('postgres row lock', () => {
  afterAll(async () => {
    await withClient(async (client) => {
      await client.query('DELETE FROM time_slots WHERE id = $1', [slotId]);
    });
  });

  it('lets exactly one of two simultaneous holds win', async () => {
    await resetSlot();
    const holds = new HoldsService(
      new PgNaiveHoldRepository(databaseUrl),
      'protected',
    );
    const settled = await Promise.allSettled([
      holds.createHold(actor, { practitionerId, serviceId, startsAt }),
      holds.createHold(actor, { practitionerId, serviceId, startsAt }),
    ]);

    const won = settled.filter((item) => item.status === 'fulfilled');
    const lost = settled.filter((item) => item.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    const reason = (lost[0] as PromiseRejectedResult).reason as DomainError;
    expect(reason).toBeInstanceOf(DomainError);
    expect(reason.code).toBe('slot_unavailable');

    const state = await withClient(async (client) => {
      const rows = await client.query<{ state: string }>(
        'SELECT state FROM time_slots WHERE id = $1',
        [slotId],
      );
      return rows.rows[0]?.state;
    });
    expect(state).toBe('held');
  });
});
