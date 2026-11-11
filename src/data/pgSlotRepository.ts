// Requests travel interface -> domain -> data. SQL stays in this folder.

import pg from 'pg';
import type { Slot, SlotRepository, SlotState } from '../domain/slotRepository';

type SlotRow = {
  id: string;
  practitioner_id: string;
  starts_at: Date;
  ends_at: Date;
  state: SlotState;
};

export class PgSlotRepository implements SlotRepository {
  constructor(private readonly databaseUrl: string) {}

  async findByPractitionerAndStart(
    practitionerId: string,
    startsAt: Date,
  ): Promise<Slot | null> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const result = await client.query<SlotRow>(
        `SELECT id, practitioner_id, starts_at, ends_at, state
         FROM time_slots
         WHERE practitioner_id = $1 AND starts_at = $2`,
        [practitionerId, startsAt],
      );
      const row = result.rows[0];
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        practitionerId: row.practitioner_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        state: row.state,
      };
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
