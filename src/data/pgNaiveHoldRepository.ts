// Requests travel interface -> domain -> data. SQL stays in this folder.
// Demo-only and unsafe: writeHold does not take SELECT FOR UPDATE.

import pg from 'pg';
import {
  isHoldable,
  type HoldSlot,
  type NaiveHoldRepository,
} from '../domain/naiveHolds';
import type { Appointment, ConfirmLockResult } from '../domain/appointments';
import type {
  HoldLockResult,
  IdempotencyClaim,
} from '../domain/protectedHolds';
import type { Schedule, WorkingWindow } from '../domain/scheduleRules';

const CLINIC_TIME_ZONE = 'America/Toronto';

type ScheduleRow = {
  duration_minutes: number | null;
};

type WindowRow = {
  day_of_week: number;
  start_time: string;
  end_time: string;
};

type SlotRow = {
  id: string;
  practitioner_id: string;
  starts_at: Date;
  ends_at: Date;
  state: HoldSlot['state'];
  service_id: string | null;
  held_by_user_id: string | null;
  hold_expires_at: Date | null;
};

export class PgNaiveHoldRepository implements NaiveHoldRepository {
  constructor(private readonly databaseUrl: string) {}

  async loadSchedule(
    practitionerId: string,
    serviceId: string,
  ): Promise<Schedule> {
    const service = await this.query<ScheduleRow>(
      `SELECT s.duration_minutes
       FROM services s
       JOIN practitioner_services ps ON ps.service_id = s.id
       WHERE ps.practitioner_id = $1 AND s.id = $2`,
      [practitionerId, serviceId],
    );
    const windows = await this.query<WindowRow>(
      `SELECT day_of_week, start_time::text, end_time::text
       FROM working_hours
       WHERE practitioner_id = $1
       ORDER BY day_of_week, start_time`,
      [practitionerId],
    );
    return {
      offersService: service.rows.length > 0,
      timeZone: CLINIC_TIME_ZONE,
      durationMinutes: service.rows[0]?.duration_minutes ?? 0,
      windows: windows.rows.map(windowFromRow),
    };
  }

  async findSlot(
    practitionerId: string,
    startsAt: Date,
  ): Promise<HoldSlot | null> {
    const result = await this.query<SlotRow>(
      `SELECT id, practitioner_id, starts_at, ends_at, state,
              service_id, held_by_user_id, hold_expires_at
       FROM time_slots
       WHERE practitioner_id = $1 AND starts_at = $2`,
      [practitionerId, startsAt],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return slotFromRow(row);
  }

  async writeHold(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
  }): Promise<void> {
    await this.query(
      `UPDATE time_slots
       SET state = 'held',
           service_id = $2,
           held_by_user_id = $3,
           hold_expires_at = $4,
           version = version + 1
       WHERE id = $1`,
      [input.slotId, input.serviceId, input.userId, input.holdExpiresAt],
    );
  }

  async holdWithLock(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
    now: Date;
    idempotency?: IdempotencyClaim;
  }): Promise<HoldLockResult> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      if (input.idempotency) {
        const existing = await client.query<{
          request_hash: string;
          response_body: unknown;
        }>(
          `SELECT request_hash, response_body
           FROM idempotency_keys
           WHERE idempotency_key = $1 AND endpoint = $2 AND subject = $3
           FOR UPDATE`,
          [
            input.idempotency.key,
            input.idempotency.endpoint,
            input.idempotency.subject,
          ],
        );
        const stored = existing.rows[0];
        if (stored) {
          await client.query('ROLLBACK');
          if (stored.request_hash !== input.idempotency.requestHash) {
            return { kind: 'reuse' };
          }
          return { kind: 'replay', body: stored.response_body };
        }
      }
      const locked = await client.query<SlotRow>(
        `SELECT id, practitioner_id, starts_at, ends_at, state,
                service_id, held_by_user_id, hold_expires_at
         FROM time_slots
         WHERE id = $1
         FOR UPDATE`,
        [input.slotId],
      );
      const row = locked.rows[0];
      if (!row || !isHoldable(slotFromRow(row), input.now)) {
        await client.query('ROLLBACK');
        return { kind: 'unavailable' };
      }
      await client.query(
        `UPDATE time_slots
         SET state = 'held',
             service_id = $2,
             held_by_user_id = $3,
             hold_expires_at = $4,
             version = version + 1
         WHERE id = $1`,
        [input.slotId, input.serviceId, input.userId, input.holdExpiresAt],
      );
      if (input.idempotency) {
        const responseBody = {
          id: row.id,
          practitionerId: row.practitioner_id,
          serviceId: input.serviceId,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          holdExpiresAt: input.holdExpiresAt,
          state: 'held',
        };
        // The idempotency row is written in this same transaction as the hold.
        // Writing it before the hold would replay a failed hold as success.
        // Writing it after commit would let a retry create a second hold.
        await client.query(
          `INSERT INTO idempotency_keys (
             idempotency_key, endpoint, subject, request_hash, response_body
           )
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            input.idempotency.key,
            input.idempotency.endpoint,
            input.idempotency.subject,
            input.idempotency.requestHash,
            JSON.stringify(responseBody),
          ],
        );
      }
      await client.query('COMMIT');
      return { kind: 'held' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  async confirmWithLock(input: {
    holdId: string;
    actorId: string;
    now: Date;
    idempotency?: IdempotencyClaim;
  }): Promise<ConfirmLockResult> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      if (input.idempotency) {
        const existing = await client.query<{
          request_hash: string;
          response_body: unknown;
        }>(
          `SELECT request_hash, response_body
           FROM idempotency_keys
           WHERE idempotency_key = $1 AND endpoint = $2 AND subject = $3
           FOR UPDATE`,
          [
            input.idempotency.key,
            input.idempotency.endpoint,
            input.idempotency.subject,
          ],
        );
        const stored = existing.rows[0];
        if (stored) {
          await client.query('ROLLBACK');
          if (stored.request_hash !== input.idempotency.requestHash) {
            return { kind: 'reuse' };
          }
          return { kind: 'replay', body: stored.response_body };
        }
      }
      const locked = await client.query<SlotRow>(
        `SELECT id, practitioner_id, starts_at, ends_at, state,
                service_id, held_by_user_id, hold_expires_at
         FROM time_slots
         WHERE id = $1
         FOR UPDATE`,
        [input.holdId],
      );
      const row = locked.rows[0];
      if (
        !row ||
        row.state !== 'held' ||
        row.held_by_user_id !== input.actorId ||
        row.service_id === null
      ) {
        await client.query('ROLLBACK');
        return { kind: 'missing' };
      }
      if (
        row.hold_expires_at === null ||
        row.hold_expires_at.getTime() <= input.now.getTime()
      ) {
        await client.query('ROLLBACK');
        return { kind: 'expired' };
      }
      const inserted = await client.query<{ id: string; version: number }>(
        `INSERT INTO appointments (time_slot_id, patient_id, state)
         VALUES ($1, $2, 'booked')
         RETURNING id, version`,
        [row.id, input.actorId],
      );
      await client.query(
        `UPDATE time_slots
         SET state = 'booked',
             hold_expires_at = NULL,
             held_by_user_id = NULL,
             version = version + 1
         WHERE id = $1`,
        [row.id],
      );
      const appointment: Appointment = {
        id: inserted.rows[0].id,
        patientId: input.actorId,
        practitionerId: row.practitioner_id,
        serviceId: row.service_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        state: 'booked',
        version: inserted.rows[0].version,
      };
      if (input.idempotency) {
        // Same rule as holds: the key is stored in this transaction, not before
        // or after it, so a retry cannot book a second appointment.
        await client.query(
          `INSERT INTO idempotency_keys (
             idempotency_key, endpoint, subject, request_hash, response_body
           )
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            input.idempotency.key,
            input.idempotency.endpoint,
            input.idempotency.subject,
            input.idempotency.requestHash,
            JSON.stringify({
              ...appointment,
              startsAt: appointment.startsAt.toISOString(),
              endsAt: appointment.endsAt.toISOString(),
            }),
          ],
        );
      }
      await client.query('COMMIT');
      return { kind: 'confirmed', appointment };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.end().catch(() => undefined);
    }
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

function windowFromRow(row: WindowRow): WorkingWindow {
  return {
    dayOfWeek: row.day_of_week,
    startMinutes: clockMinutes(row.start_time),
    endMinutes: clockMinutes(row.end_time),
  };
}

function clockMinutes(value: string): number {
  const [hour, minute] = value.split(':');
  return Number(hour) * 60 + Number(minute);
}

function slotFromRow(row: SlotRow): HoldSlot {
  return {
    id: row.id,
    practitionerId: row.practitioner_id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    state: row.state,
    serviceId: row.service_id,
    heldByUserId: row.held_by_user_id,
    holdExpiresAt: row.hold_expires_at,
  };
}
