-- A reminder that is still unsent close to the appointment is dropped.

-- Up Migration

ALTER TABLE notifications
  DROP CONSTRAINT notifications_status_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_status_check
  CHECK (status IN ('pending', 'sent', 'failed', 'dropped'));

-- Down Migration

ALTER TABLE notifications
  DROP CONSTRAINT notifications_status_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_status_check
  CHECK (status IN ('pending', 'sent', 'failed'));
