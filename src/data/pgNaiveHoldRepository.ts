// Requests travel interface -> domain -> data. SQL stays in this folder.
// Demo-only and unsafe: writeHold does not take SELECT FOR UPDATE.

import pg from 'pg';
import type { BookingSession } from '../domain/appointments';
import {
  DROP_PENDING_REMINDERS_SQL,
  insertNotification,
} from './pgNotificationRepository';
import type { HoldSlot, NaiveHoldRepository } from '../domain/naiveHolds';
import type {
  HoldSession,
  IdempotencyClaim,
  StoredIdempotency,
} from '../domain/protectedHolds';
import type {
  LockedAppointment,
  RescheduleRepository,
  RescheduleSession,
} from '../domain/reschedule';
import type { Schedule, WorkingWindow } from '../domain/scheduleRules';

export const LOCK_SLOTS_ORDERED_SQL = `SELECT id, practitioner_id, starts_at, ends_at, state,
       service_id, held_by_user_id, hold_expires_at
FROM time_slots
WHERE id = ANY($1::uuid[])
ORDER BY id
FOR UPDATE`;

export const RESCHEDULE_APPOINTMENT_SQL = `UPDATE appointments
SET time_slot_id = $3,
    version = version + 1
WHERE id = $1 AND version = $2 AND state = 'booked'
RETURNING id, version`;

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

type LockedAppointmentRow = {
  id: string;
  time_slot_id: string;
  patient_id: string;
  practitioner_id: string;
  service_id: string;
  clinic_id: string;
  starts_at: Date;
  ends_at: Date;
  state: 'booked' | 'cancelled';
  version: number;
  preferred_channel: 'email' | 'sms';
};

export class PgNaiveHoldRepository
  implements NaiveHoldRepository, RescheduleRepository
{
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

  async transaction<T>(run: (session: HoldSession) => Promise<T>): Promise<T> {
    return this.connect(async (client) => run(holdSession(client)));
  }

  async book<T>(run: (session: BookingSession) => Promise<T>): Promise<T> {
    return this.connect(async (client) =>
      run({
        ...holdSession(client),
        insertAppointment: async (input) => {
          const inserted = await client.query<{ id: string; version: number }>(
            `INSERT INTO appointments (
               time_slot_id, patient_id, service_id, preferred_channel, state
             )
             VALUES ($1, $2, $3, $4, 'booked')
             RETURNING id, version`,
            [
              input.timeSlotId,
              input.patientId,
              input.serviceId,
              input.preferredChannel ?? 'email',
            ],
          );
          return {
            id: inserted.rows[0].id,
            version: Number(inserted.rows[0].version),
          };
        },
        markSlotBooked: async (slotId) => {
          await client.query(
            `UPDATE time_slots
             SET state = 'booked',
                 hold_expires_at = NULL,
                 held_by_user_id = NULL,
                 version = version + 1
             WHERE id = $1`,
            [slotId],
          );
        },
        insertNotification: (draft) => insertNotification(client, draft),
      }),
    );
  }

  async reschedule<T>(
    run: (session: RescheduleSession) => Promise<T>,
  ): Promise<T> {
    return this.connect(async (client) => {
      const base = holdSession(client);
      return run({
        lockIdempotency: base.lockIdempotency,
        readIdempotency: base.readIdempotency,
        saveIdempotency: base.saveIdempotency,
        lockAppointment: async (id) => {
          const locked = await client.query<LockedAppointmentRow>(
            `SELECT appointment.id,
                    appointment.time_slot_id,
                    appointment.patient_id,
                    appointment.service_id,
                    appointment.state,
                    appointment.version,
                    appointment.preferred_channel,
                    slot.practitioner_id,
                    slot.starts_at,
                    slot.ends_at,
                    practitioner.clinic_id
             FROM appointments AS appointment
             JOIN time_slots AS slot ON slot.id = appointment.time_slot_id
             JOIN practitioners AS practitioner ON practitioner.id = slot.practitioner_id
             WHERE appointment.id = $1
             FOR UPDATE OF appointment`,
            [id],
          );
          const row = locked.rows[0];
          return row ? lockedAppointmentFromRow(row) : null;
        },
        lockSlots: async (slotIds) => {
          const locked = await client.query<SlotRow>(LOCK_SLOTS_ORDERED_SQL, [
            slotIds,
          ]);
          const map = new Map<string, HoldSlot>();
          for (const row of locked.rows) {
            map.set(row.id, slotFromRow(row));
          }
          return map;
        },
        releaseSlot: async (slotId) => {
          await client.query(
            `UPDATE time_slots
             SET state = 'open',
                 service_id = NULL,
                 hold_expires_at = NULL,
                 held_by_user_id = NULL,
                 version = version + 1
             WHERE id = $1 AND state = 'booked'`,
            [slotId],
          );
        },
        bookSlot: async (slotId, serviceId) => {
          await client.query(
            `UPDATE time_slots
             SET state = 'booked',
                 service_id = $2,
                 hold_expires_at = NULL,
                 held_by_user_id = NULL,
                 version = version + 1
             WHERE id = $1`,
            [slotId, serviceId],
          );
        },
        moveAppointment: async (input) => {
          const updated = await client.query<{ id: string; version: number }>(
            RESCHEDULE_APPOINTMENT_SQL,
            [input.id, input.version, input.newSlotId],
          );
          const row = updated.rows[0];
          return row ? { version: Number(row.version) } : null;
        },
        dropPendingReminders: async (appointmentId) => {
          await client.query(DROP_PENDING_REMINDERS_SQL, [appointmentId]);
        },
        insertNotification: (draft) => insertNotification(client, draft),
      });
    });
  }

  private async connect<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      const result = await run(client);
      await client.query('COMMIT');
      return result;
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

function holdSession(client: pg.Client): HoldSession {
  return {
    lockIdempotency: async (claim) => {
      // FOR UPDATE locks nothing when the key row is not there yet.
      // This lock is held until the transaction ends, so a second
      // request with the same key waits and then reads the stored row.
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [idempotencyLockName(claim)],
      );
    },
    readIdempotency: (claim) => readIdempotency(client, claim),
    lockSlot: async (slotId) => {
      const locked = await client.query<SlotRow>(
        `SELECT id, practitioner_id, starts_at, ends_at, state,
                service_id, held_by_user_id, hold_expires_at
         FROM time_slots
         WHERE id = $1
         FOR UPDATE`,
        [slotId],
      );
      const row = locked.rows[0];
      return row ? slotFromRow(row) : null;
    },
    writeHold: async (input) => {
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
    },
    saveIdempotency: async (claim, body) => {
      // The key is stored in this same transaction as the hold or booking.
      // Writing it before the change would replay a failed write as success.
      // Writing it after commit would let a retry create a second one.
      await client.query('SAVEPOINT idempotency_insert');
      try {
        await client.query(
          `INSERT INTO idempotency_keys (
             idempotency_key, endpoint, subject, request_hash, response_body
           )
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            claim.key,
            claim.endpoint,
            claim.subject,
            claim.requestHash,
            JSON.stringify(body),
          ],
        );
        await client.query('RELEASE SAVEPOINT idempotency_insert');
        return null;
      } catch (error) {
        if (!isIdempotencyUnique(error)) {
          throw error;
        }
        await client.query('ROLLBACK TO SAVEPOINT idempotency_insert');
        return readIdempotency(client, claim);
      }
    },
  };
}

function idempotencyLockName(claim: IdempotencyClaim): string {
  return `${claim.endpoint}\n${claim.subject}\n${claim.key}`;
}

async function readIdempotency(
  client: pg.Client,
  claim: IdempotencyClaim,
): Promise<StoredIdempotency | null> {
  const existing = await client.query<{
    request_hash: string;
    response_body: unknown;
  }>(
    `SELECT request_hash, response_body
     FROM idempotency_keys
     WHERE idempotency_key = $1 AND endpoint = $2 AND subject = $3`,
    [claim.key, claim.endpoint, claim.subject],
  );
  const stored = existing.rows[0];
  if (!stored) {
    return null;
  }
  return { requestHash: stored.request_hash, body: stored.response_body };
}

function isIdempotencyUnique(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505' &&
    (error as { constraint?: unknown }).constraint ===
      'idempotency_keys_identity_unique'
  );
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

function lockedAppointmentFromRow(
  row: LockedAppointmentRow,
): LockedAppointment {
  return {
    id: row.id,
    timeSlotId: row.time_slot_id,
    patientId: row.patient_id,
    practitionerId: row.practitioner_id,
    serviceId: row.service_id,
    clinicId: row.clinic_id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    state: row.state,
    version: Number(row.version),
    preferredChannel: row.preferred_channel ?? 'email',
  };
}
