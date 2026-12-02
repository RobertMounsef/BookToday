import pg from 'pg';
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

type ClaimRow = {
  id: string;
  appointment_id: string;
  channel: 'email' | 'sms';
  payload: unknown;
  attempt_count: number;
  correlation_id: string;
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

export class PgNotificationRepository {
  constructor(private readonly databaseUrl: string) {}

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

function payloadRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}
