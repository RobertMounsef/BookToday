import pg from 'pg';
import type { ClaimBatch } from '../domain/workerLoop';
import type { ClaimedNotification, NotificationDraft } from '../domain/outbox';
import { notificationParameters } from '../domain/outbox';

export const INSERT_NOTIFICATION_SQL = `INSERT INTO notifications (
  appointment_id, channel, payload, correlation_id
) VALUES ($1, $2, $3::jsonb, $4)`;

export const CLAIM_NOTIFICATIONS_SQL = `SELECT id, appointment_id, channel, payload,
       attempt_count, correlation_id
FROM notifications
WHERE status = 'pending'
ORDER BY created_at, id
FOR UPDATE SKIP LOCKED
LIMIT 20`;

const MARK_SENT_SQL = `UPDATE notifications
SET status = 'sent'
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
        finish: async () => {
          for (const row of result.rows) {
            await client.query(MARK_SENT_SQL, [row.id]);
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
