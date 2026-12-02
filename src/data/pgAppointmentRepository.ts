// Requests travel interface -> domain -> data. SQL stays in this folder.

import pg from 'pg';
import type { Appointment, AppointmentRecords } from '../domain/appointments';
import type { NotificationDraft } from '../domain/outbox';
import {
  DROP_PENDING_REMINDERS_SQL,
  insertNotification,
} from './pgNotificationRepository';

export const CANCEL_APPOINTMENT_SQL = `UPDATE appointments
   SET state = 'cancelled',
       version = version + 1
   WHERE id = $1 AND version = $2 AND state = 'booked'
   RETURNING id, time_slot_id`;

type AppointmentRow = {
  id: string;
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

const SELECT_APPOINTMENT = `SELECT appointment.id,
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
JOIN practitioners AS practitioner ON practitioner.id = slot.practitioner_id`;

export class PgAppointmentRepository implements AppointmentRecords {
  constructor(private readonly databaseUrl: string) {}

  async listBetween(from: Date, to: Date): Promise<Appointment[]> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const result = await client.query<AppointmentRow>(
        `${SELECT_APPOINTMENT}
         WHERE slot.starts_at >= $1 AND slot.starts_at < $2
         ORDER BY slot.starts_at`,
        [from, to],
      );
      return result.rows.map(appointmentFromRow);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  async findById(id: string): Promise<Appointment | null> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const result = await client.query<AppointmentRow>(
        `${SELECT_APPOINTMENT} WHERE appointment.id = $1`,
        [id],
      );
      const row = result.rows[0];
      return row ? appointmentFromRow(row) : null;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  async cancel(input: {
    id: string;
    version: number;
    notification: NotificationDraft;
  }): Promise<Appointment | null> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const appointment = await cancelInTransaction(client, input);
      return appointment;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}

export async function cancelInTransaction(
  client: pg.Client,
  input: { id: string; version: number; notification: NotificationDraft },
): Promise<Appointment | null> {
  await client.query('BEGIN');
  const updated = await client.query<{ id: string; time_slot_id: string }>(
    CANCEL_APPOINTMENT_SQL,
    [input.id, input.version],
  );
  const row = updated.rows[0];
  if (!row) {
    await client.query('COMMIT');
    return null;
  }
  await client.query(
    `UPDATE time_slots
     SET state = 'open',
         service_id = NULL,
         hold_expires_at = NULL,
         held_by_user_id = NULL,
         version = version + 1
     WHERE id = $1 AND state = 'booked'`,
    [row.time_slot_id],
  );
  await client.query(DROP_PENDING_REMINDERS_SQL, [input.id]);
  await insertNotification(client, input.notification);
  const loaded = await client.query<AppointmentRow>(
    `${SELECT_APPOINTMENT} WHERE appointment.id = $1`,
    [row.id],
  );
  await client.query('COMMIT');
  const appointment = loaded.rows[0];
  return appointment ? appointmentFromRow(appointment) : null;
}

function appointmentFromRow(row: AppointmentRow): Appointment {
  return {
    id: row.id,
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
