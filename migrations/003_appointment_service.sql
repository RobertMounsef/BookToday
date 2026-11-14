-- An appointment keeps the service it was booked for.
-- time_slots.service_id is cleared when that slot goes back to open,
-- so a later cancel would otherwise lose the service on the appointment.

-- Up Migration

ALTER TABLE appointments
  ADD COLUMN service_id uuid REFERENCES services (id) ON DELETE RESTRICT;

UPDATE appointments AS appointment
SET service_id = slot.service_id
FROM time_slots AS slot
WHERE appointment.time_slot_id = slot.id
  AND appointment.service_id IS NULL
  AND slot.service_id IS NOT NULL;

ALTER TABLE appointments
  ALTER COLUMN service_id SET NOT NULL;

-- Down Migration

ALTER TABLE appointments
  DROP COLUMN service_id;
