-- Core clinic, schedule, hold, and booking tables.
-- Plain SQL so each column and constraint is the statement Postgres runs.
-- No version column, no overlap exclusion, and no idempotency table: those are migration 002.

-- Up Migration

CREATE TABLE clinics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
);

-- Login accounts. A practitioner is a schedule resource, not a user.
-- TokenRequest is email plus password, so email is unique across clinics.
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics (id) ON DELETE RESTRICT,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL,
  CONSTRAINT users_email_unique UNIQUE (email),
  CONSTRAINT users_role_check CHECK (role IN ('patient', 'staff'))
);

CREATE INDEX users_clinic_id_idx ON users (clinic_id);

CREATE TABLE practitioners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics (id) ON DELETE RESTRICT,
  name text NOT NULL
);

CREATE INDEX practitioners_clinic_id_idx ON practitioners (clinic_id);

-- duration_minutes is the grid the availability and hold rules use.
CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics (id) ON DELETE RESTRICT,
  name text NOT NULL,
  duration_minutes integer NOT NULL,
  CONSTRAINT services_duration_check CHECK (duration_minutes > 0)
);

CREATE INDEX services_clinic_id_idx ON services (clinic_id);

-- Which practitioners offer which services.
CREATE TABLE practitioner_services (
  practitioner_id uuid NOT NULL REFERENCES practitioners (id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  PRIMARY KEY (practitioner_id, service_id)
);

CREATE INDEX practitioner_services_service_id_idx
  ON practitioner_services (service_id);

-- Recurring clock times, not a single instant, so these are time-of-day columns.
-- day_of_week uses PostgreSQL's EXTRACT(DOW): 0 is Sunday.
-- Overlapping windows are intentionally allowed; the exclusion constraint is migration 002.
CREATE TABLE working_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL REFERENCES practitioners (id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  CONSTRAINT working_hours_day_check CHECK (day_of_week BETWEEN 0 AND 6),
  CONSTRAINT working_hours_interval_check CHECK (end_time > start_time)
);

CREATE INDEX working_hours_practitioner_id_idx
  ON working_hours (practitioner_id, day_of_week);

-- One row per bookable start time for a practitioner.
-- service_id and held_by_user_id are empty while the slot is open.
-- They are set together when a patient holds that start for one service.
CREATE TABLE time_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practitioner_id uuid NOT NULL REFERENCES practitioners (id) ON DELETE CASCADE,
  service_id uuid REFERENCES services (id) ON DELETE RESTRICT,
  held_by_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'open',
  hold_expires_at timestamptz,
  CONSTRAINT time_slots_practitioner_start_unique UNIQUE (practitioner_id, starts_at),
  CONSTRAINT time_slots_state_check CHECK (state IN ('open', 'held', 'booked')),
  CONSTRAINT time_slots_interval_check CHECK (ends_at > starts_at),
  CONSTRAINT time_slots_hold_shape_check CHECK (
    (
      state = 'open'
      AND hold_expires_at IS NULL
      AND held_by_user_id IS NULL
      AND service_id IS NULL
    )
    OR (
      state = 'held'
      AND hold_expires_at IS NOT NULL
      AND held_by_user_id IS NOT NULL
      AND service_id IS NOT NULL
    )
    OR (
      state = 'booked'
      AND hold_expires_at IS NULL
      AND held_by_user_id IS NULL
      AND service_id IS NOT NULL
    )
  )
);

CREATE INDEX time_slots_service_id_idx ON time_slots (service_id);
CREATE INDEX time_slots_held_by_user_id_idx ON time_slots (held_by_user_id);

-- A cancelled row stays so it can still be read. Only one booked row per slot,
-- so the same start can be booked again after a cancellation.
CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  time_slot_id uuid NOT NULL REFERENCES time_slots (id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  state text NOT NULL DEFAULT 'booked',
  CONSTRAINT appointments_state_check CHECK (state IN ('booked', 'cancelled'))
);

CREATE UNIQUE INDEX appointments_one_booked_per_slot_idx
  ON appointments (time_slot_id)
  WHERE state = 'booked';

CREATE INDEX appointments_patient_id_idx ON appointments (patient_id);
CREATE INDEX appointments_time_slot_id_idx ON appointments (time_slot_id);

-- Down Migration

DROP TABLE appointments;
DROP TABLE time_slots;
DROP TABLE working_hours;
DROP TABLE practitioner_services;
DROP TABLE services;
DROP TABLE practitioners;
DROP TABLE users;
DROP TABLE clinics;
