import pg from 'pg';
import type {
  FailedNotification,
  FailedNotificationRecords,
} from '../domain/failedNotifications';
import type { ClaimBatch } from '../domain/workerLoop';
import type { ClaimedNotification, NotificationDraft } from '../domain/outbox';
import { notificationParameters } from '../domain/outbox';
import type { DeliveryUpdate } from '../domain/providerRetry';
import { safeProviderError } from '../domain/providerRetry';

export const INSERT_NOTIFICATION_SQL = `INSERT INTO notifications (
  appointment_id, channel, payload, correlation_id, next_attempt_at
) VALUES ($1, $2, $3::jsonb, $4, COALESCE($5::timestamptz, now()))`;

export const CLAIM_NOTIFICATIONS_SQL = `SELECT id, appointment_id, channel, payload,
       attempt_count, correlation_id
FROM notifications
WHERE status = 'pending' AND next_attempt_at <= now()
ORDER BY next_attempt_at, id
FOR UPDATE SKIP LOCKED
LIMIT 20`;

export const MARK_SENT_SQL = `UPDATE notifications
SET status = 'sent',
    attempt_count = attempt_count + 1,
    last_error = NULL
WHERE id = $1 AND status = 'pending' AND attempt_count < 6`;

export const RETRY_NOTIFICATION_SQL = `UPDATE notifications
SET attempt_count = attempt_count + 1,
    next_attempt_at = $2,
    last_error = $3
WHERE id = $1 AND status = 'pending' AND attempt_count < 6`;

export const DROP_NOTIFICATION_SQL = `UPDATE notifications
SET status = 'dropped'
WHERE id = $1 AND status = 'pending'`;

export const DROP_PENDING_REMINDERS_SQL = `UPDATE notifications
SET status = 'dropped'
WHERE appointment_id = $1
  AND status = 'pending'
  AND payload->>'kind' = 'reminder'`;

export const FAIL_NOTIFICATION_SQL = `UPDATE notifications
SET status = 'failed',
    attempt_count = LEAST(attempt_count + 1, 6),
    last_error = $2
WHERE id = $1 AND status = 'pending'`;

const FAILED_NOTIFICATION_SELECT = `SELECT n.id,
       n.appointment_id,
       p.clinic_id,
       a.patient_id,
       s.practitioner_id,
       a.service_id,
       s.starts_at,
       n.channel,
       n.status,
       n.attempt_count,
       n.last_error,
       n.correlation_id,
       n.created_at
FROM notifications n
JOIN appointments a ON a.id = n.appointment_id
JOIN time_slots s ON s.id = a.time_slot_id
JOIN practitioners p ON p.id = s.practitioner_id`;

export const LIST_FAILED_NOTIFICATIONS_SQL = `${FAILED_NOTIFICATION_SELECT}
WHERE n.status = 'failed' AND p.clinic_id = $1
ORDER BY n.created_at DESC, n.id`;

export const FIND_FAILED_NOTIFICATION_SQL = `${FAILED_NOTIFICATION_SELECT}
WHERE n.status = 'failed' AND n.id = $1`;

type ClaimRow = {
  id: string;
  appointment_id: string;
  channel: 'email' | 'sms';
  payload: unknown;
  attempt_count: number;
  correlation_id: string;
};

type FailedNotificationRow = {
  id: string;
  appointment_id: string;
  clinic_id: string;
  patient_id: string;
  practitioner_id: string;
  service_id: string;
  starts_at: Date;
  channel: 'email' | 'sms';
  status: 'failed';
  attempt_count: number;
  last_error: string | null;
  correlation_id: string;
  created_at: Date;
};

export async function insertNotification(
  client: pg.Client,
  draft: NotificationDraft,
): Promise<void> {
  const values = notificationParameters(draft);
  await client.query(INSERT_NOTIFICATION_SQL, [
    values.appointmentId,
    values.channel,
    values.payload,
    values.correlationId,
    values.nextAttemptAt,
  ]);
}

export class PgNotificationRepository implements FailedNotificationRecords {
  constructor(private readonly databaseUrl: string) {}

  async listFailedByClinic(clinicId: string): Promise<FailedNotification[]> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const result = await client.query<FailedNotificationRow>(
        LIST_FAILED_NOTIFICATIONS_SQL,
        [clinicId],
      );
      return result.rows.map(failedFromRow);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  async findFailedById(id: string): Promise<FailedNotification | null> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const result = await client.query<FailedNotificationRow>(
        FIND_FAILED_NOTIFICATION_SQL,
        [id],
      );
      const row = result.rows[0];
      return row ? failedFromRow(row) : null;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  async claim(): Promise<ClaimBatch> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    let open = true;
    const close = async (sql: 'COMMIT' | 'ROLLBACK'): Promise<void> => {
      if (!open) {
        return;
      }
      open = false;
      try {
        await client.query(sql);
      } finally {
        await client.end().catch(() => undefined);
      }
    };
    try {
      await client.query('BEGIN');
      const result = await client.query<ClaimRow>(CLAIM_NOTIFICATIONS_SQL);
      return {
        rows: result.rows.map(claimedFromRow),
        finish: async (results: DeliveryUpdate[]) => {
          for (const result of results) {
            await applyDeliveryUpdate(client, result);
          }
          await close('COMMIT');
        },
        abort: async () => {
          await close('ROLLBACK');
        },
      };
    } catch (error) {
      await close('ROLLBACK');
      throw error;
    }
  }
}

export async function applyDeliveryUpdate(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  update: DeliveryUpdate,
): Promise<void> {
  if (update.outcome === 'sent') {
    await client.query(MARK_SENT_SQL, [update.id]);
    return;
  }
  if (update.outcome === 'dropped') {
    await client.query(DROP_NOTIFICATION_SQL, [update.id]);
    return;
  }
  const error = safeProviderError(update.error ?? 'Provider request failed');
  if (update.outcome === 'retry') {
    await client.query(RETRY_NOTIFICATION_SQL, [
      update.id,
      update.nextAttemptAt,
      error,
    ]);
    return;
  }
  await client.query(FAIL_NOTIFICATION_SQL, [update.id, error]);
}

function claimedFromRow(row: ClaimRow): ClaimedNotification {
  return {
    id: row.id,
    appointmentId: row.appointment_id,
    channel: row.channel,
    payload: payloadRecord(row.payload),
    attemptCount: Number(row.attempt_count),
    correlationId: row.correlation_id,
  };
}

function failedFromRow(row: FailedNotificationRow): FailedNotification {
  return {
    id: row.id,
    appointmentId: row.appointment_id,
    clinicId: row.clinic_id,
    patientId: row.patient_id,
    practitionerId: row.practitioner_id,
    serviceId: row.service_id,
    startsAt: new Date(row.starts_at),
    channel: row.channel,
    status: 'failed',
    attemptCount: Number(row.attempt_count),
    lastError: row.last_error,
    correlationId: row.correlation_id,
    createdAt: new Date(row.created_at),
  };
}

function payloadRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}
