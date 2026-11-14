import pg from 'pg';
import { hashPassword } from '../domain/password';
import {
  DEMO_HORIZON_DAYS,
  DEMO_SLOTS_PER_PRACTITIONER,
  DEMO_TIME_ZONE,
  buildSlots,
  demoClinic,
  demoPractitioners,
  demoServices,
  demoUsers,
  demoWorkingHours,
  slotDurationMinutes,
} from './demoClinic';

type SqlQuery = (sql: string, params?: readonly unknown[]) => Promise<unknown>;

export type SeedDb = {
  query: SqlQuery;
};

export type SeedResult = {
  slots: number;
};

// Inserts the demo clinic. Fixed ids and ON CONFLICT DO NOTHING make a second
// startup skip rows that are already there, including slots for the same start.
export async function seedDemoClinic(
  db: SeedDb,
  now: Date = new Date(),
  hash: (password: string) => Promise<string> = hashPassword,
): Promise<SeedResult> {
  await db.query(
    `INSERT INTO clinics (id, name)
     VALUES ($1, $2)
     ON CONFLICT (id) DO NOTHING`,
    [demoClinic.id, demoClinic.name],
  );

  for (const user of demoUsers) {
    await db.query(
      `INSERT INTO users (id, clinic_id, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING`,
      [
        user.id,
        demoClinic.id,
        user.email,
        await hash(user.password),
        user.role,
      ],
    );
  }

  for (const practitioner of demoPractitioners) {
    await db.query(
      `INSERT INTO practitioners (id, clinic_id, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO NOTHING`,
      [practitioner.id, demoClinic.id, practitioner.name],
    );
  }

  for (const service of demoServices) {
    await db.query(
      `INSERT INTO services (id, clinic_id, name, duration_minutes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [service.id, demoClinic.id, service.name, service.durationMinutes],
    );
  }

  for (const practitioner of demoPractitioners) {
    for (const serviceId of practitioner.serviceIds) {
      await db.query(
        `INSERT INTO practitioner_services (practitioner_id, service_id)
         VALUES ($1, $2)
         ON CONFLICT (practitioner_id, service_id) DO NOTHING`,
        [practitioner.id, serviceId],
      );
    }
  }

  for (const hours of demoWorkingHours()) {
    await db.query(
      `INSERT INTO working_hours (
         id, practitioner_id, day_of_week, start_time, end_time
       )
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [
        hours.id,
        hours.practitionerId,
        hours.dayOfWeek,
        minutesToTime(hours.startMinutes),
        minutesToTime(hours.endMinutes),
      ],
    );
  }

  let slots = 0;
  const hours = demoWorkingHours();
  for (const practitioner of demoPractitioners) {
    const drafts = buildSlots({
      windows: hours.filter((row) => row.practitionerId === practitioner.id),
      durationMinutes: slotDurationMinutes(practitioner.id),
      from: now,
      days: DEMO_HORIZON_DAYS,
      timeZone: DEMO_TIME_ZONE,
    }).slice(0, DEMO_SLOTS_PER_PRACTITIONER);
    slots += drafts.length;
    await insertSlots(db, practitioner.id, drafts);
  }

  return { slots };
}

export async function seedDemoClinicFromUrl(
  databaseUrl: string,
  now: Date = new Date(),
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await seedDemoClinic(
      {
        query: (sql, params) => client.query(sql, params as never[]),
      },
      now,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const message =
      error instanceof Error ? error.message : 'Seeding the demo clinic failed';
    throw new Error(message.split(databaseUrl).join('[redacted]'), {
      cause: error,
    });
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function insertSlots(
  db: SeedDb,
  practitionerId: string,
  drafts: { startsAt: Date; endsAt: Date }[],
): Promise<void> {
  const chunkSize = 100;
  for (let offset = 0; offset < drafts.length; offset += chunkSize) {
    const chunk = drafts.slice(offset, offset + chunkSize);
    const params: unknown[] = [];
    const tuples = chunk.map((slot, index) => {
      const base = index * 3;
      params.push(practitionerId, slot.startsAt, slot.endsAt);
      return `($${base + 1}, $${base + 2}, $${base + 3})`;
    });
    await db.query(
      `INSERT INTO time_slots (practitioner_id, starts_at, ends_at)
       VALUES ${tuples.join(', ')}
       ON CONFLICT ON CONSTRAINT time_slots_practitioner_start_unique DO NOTHING`,
      params,
    );
  }
}

function minutesToTime(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}
