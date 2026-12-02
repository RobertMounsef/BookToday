-- Retry schedule and the last provider error.
-- attempt_count stays capped at 6.

-- Up Migration

ALTER TABLE notifications
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN last_error text;

ALTER TABLE notifications
  DROP CONSTRAINT notifications_attempt_count_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_attempt_count_check
  CHECK (attempt_count >= 0 AND attempt_count <= 6);

DROP INDEX notifications_pending_claim_idx;

CREATE INDEX notifications_pending_claim_idx
  ON notifications (next_attempt_at, id)
  WHERE status = 'pending';

-- Down Migration

DROP INDEX notifications_pending_claim_idx;

CREATE INDEX notifications_pending_claim_idx
  ON notifications (created_at, id)
  WHERE status = 'pending';

ALTER TABLE notifications
  DROP CONSTRAINT notifications_attempt_count_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_attempt_count_check
  CHECK (attempt_count >= 0);

ALTER TABLE notifications
  DROP COLUMN last_error,
  DROP COLUMN next_attempt_at;
