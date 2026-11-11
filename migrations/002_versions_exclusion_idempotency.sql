-- Versions for stale-write checks, a database-level overlap guard, and stored idempotent responses.

-- Up Migration

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE time_slots
  ADD COLUMN version integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT time_slots_version_check CHECK (version >= 0);

ALTER TABLE appointments
  ADD COLUMN version integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT appointments_version_check CHECK (version >= 0);

-- The exclusion constraint is the safety net for a missed row lock.
-- btree_gist supplies uuid equality for the gist index. tstzrange is [start, end),
-- so a slot that starts when another ends is not an overlap.
ALTER TABLE time_slots
  ADD CONSTRAINT time_slots_no_overlapping_booked_excl
  EXCLUDE USING gist (
    practitioner_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  )
  WHERE (state = 'booked');

-- One stored response per key, endpoint, and token subject.
-- The same key with a different request_hash is an application error, not a second row.
CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL,
  endpoint text NOT NULL,
  subject uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  request_hash text NOT NULL,
  response_body jsonb NOT NULL,
  CONSTRAINT idempotency_keys_key_length_check CHECK (
    char_length(idempotency_key) BETWEEN 1 AND 255
  ),
  CONSTRAINT idempotency_keys_identity_unique UNIQUE (idempotency_key, endpoint, subject)
);

CREATE INDEX idempotency_keys_subject_idx ON idempotency_keys (subject);

-- Down Migration

DROP TABLE idempotency_keys;

ALTER TABLE time_slots DROP CONSTRAINT time_slots_no_overlapping_booked_excl;

ALTER TABLE time_slots DROP CONSTRAINT time_slots_version_check;
ALTER TABLE appointments DROP CONSTRAINT appointments_version_check;
ALTER TABLE time_slots DROP COLUMN version;
ALTER TABLE appointments DROP COLUMN version;

DROP EXTENSION IF EXISTS btree_gist;
