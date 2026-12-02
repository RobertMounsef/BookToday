-- Outbox rows for appointment notifications.
-- Issue 22 called this migration 003. 003_appointment_service.sql already
-- owns that number, so this file is 004. Startup applies every pending file
-- in order, so this runs automatically after 002 and 003.

-- Up Migration

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES appointments (id) ON DELETE RESTRICT,
  channel text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  correlation_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_channel_check CHECK (channel IN ('email', 'sms')),
  CONSTRAINT notifications_status_check CHECK (status IN ('pending', 'sent', 'failed')),
  CONSTRAINT notifications_attempt_count_check CHECK (attempt_count >= 0)
);

-- Supports SELECT ... FOR UPDATE SKIP LOCKED LIMIT 20 on pending rows.
CREATE INDEX notifications_pending_claim_idx
  ON notifications (created_at, id)
  WHERE status = 'pending';

-- Down Migration

DROP TABLE notifications;
