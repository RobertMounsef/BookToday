// Requests travel interface -> domain -> data. SQL stays in this folder.

import pg from 'pg';
import type { BookableSlot } from '../domain/bookable';
import type {
  AvailabilityQuery,
  DiscoveryRepository,
  PractitionerSummary,
} from '../domain/discovery';
import type { SlotState } from '../domain/slotRepository';

type PractitionerRow = {
  id: string;
  name: string;
  clinic_id: string;
};

type SlotRow = {
  starts_at: Date;
  ends_at: Date;
  state: SlotState;
  hold_expires_at: Date | null;
};

export class PgDiscoveryRepository implements DiscoveryRepository {
  constructor(private readonly databaseUrl: string) {}

  async listPractitioners(
    clinicId: string,
    serviceId: string,
  ): Promise<PractitionerSummary[]> {
    const result = await this.query<PractitionerRow>(
      `SELECT p.id, p.name, p.clinic_id
       FROM practitioners p
       JOIN practitioner_services ps ON ps.practitioner_id = p.id
       WHERE p.clinic_id = $1 AND ps.service_id = $2
       ORDER BY p.name, p.id`,
      [clinicId, serviceId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      clinicId: row.clinic_id,
    }));
  }

  async listSlots(query: AvailabilityQuery): Promise<BookableSlot[]> {
    const result = await this.query<SlotRow>(
      `SELECT ts.starts_at, ts.ends_at, ts.state, ts.hold_expires_at
       FROM time_slots ts
       JOIN practitioners p ON p.id = ts.practitioner_id
       JOIN services s ON s.id = $2 AND s.clinic_id = p.clinic_id
       JOIN practitioner_services ps
         ON ps.practitioner_id = p.id AND ps.service_id = s.id
       WHERE ts.practitioner_id = $1
         AND ts.starts_at >= $3
         AND ts.starts_at < $4
         AND ts.ends_at = ts.starts_at + make_interval(mins => s.duration_minutes)
       ORDER BY ts.starts_at`,
      [query.practitionerId, query.serviceId, query.from, query.to],
    );
    return result.rows.map((row) => ({
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      state: row.state,
      holdExpiresAt: row.hold_expires_at,
    }));
  }

  private async query<T extends pg.QueryResultRow>(
    sql: string,
    params: readonly unknown[],
  ): Promise<pg.QueryResult<T>> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      return await client.query<T>(sql, params as never[]);
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
