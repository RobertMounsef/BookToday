-- Preferred notification channel on appointments.
-- Issue 32 called this migration 004. Migrations 004 through 006 already own
-- those numbers for notifications, retries, and dropped reminders, so this
-- file is 007. Startup applies every pending file in order automatically.

-- Up Migration

ALTER TABLE appointments
  ADD COLUMN preferred_channel text NOT NULL DEFAULT 'email',
  ADD CONSTRAINT appointments_preferred_channel_check
    CHECK (preferred_channel IN ('email', 'sms'));

-- Down Migration

ALTER TABLE appointments
  DROP CONSTRAINT appointments_preferred_channel_check,
  DROP COLUMN preferred_channel;
