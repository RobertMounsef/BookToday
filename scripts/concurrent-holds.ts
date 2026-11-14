/**
 * Fire 50 holds at one open slot and print the status counts and held rows.
 *
 * Either founder can run this in the demo, from the repo root, after copying
 * .env.example to .env:
 *
 *   HOLDS_LOCKING=naive docker compose up --build
 *   npm run race:holds
 *
 * On PowerShell the first command is:
 *   $env:HOLDS_LOCKING='naive'; docker compose up --build
 *
 * If the API is down the script exits with an error. Connection failures are
 * not counted as 409.
 */
import 'dotenv/config';
import pg from 'pg';
import {
  ApiUnreachableError,
  countStatuses,
  formatStatusCounts,
  statusFrom,
} from '../src/domain/raceReport';

const ATTEMPTS = 50;
const clinicId = '10000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL must be set');
  }
  const port = process.env.PORT ?? '3000';
  const baseUrl = process.env.API_URL ?? `http://localhost:${port}`;

  const token = await login(baseUrl);
  const practitionerId = await firstPractitioner(baseUrl);
  const slot = await firstOpenSlot(baseUrl, practitionerId);
  const statuses = await Promise.all(
    Array.from({ length: ATTEMPTS }, (_, index) =>
      statusFrom(() =>
        postHold(baseUrl, token, practitionerId, slot.startsAt, index),
      ),
    ),
  );
  const heldRows = await countHeldRows(
    databaseUrl,
    practitionerId,
    slot.startsAt,
  );
  console.log(`slot ${slot.startsAt}`);
  console.log(formatStatusCounts(countStatuses(statuses)));
  console.log(`held rows: ${heldRows}`);
}

async function login(baseUrl: string): Promise<string> {
  const response = await getOrFail(`${baseUrl}/v1/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'ada.patient@booktoday.local',
      password: 'demo-patient',
    }),
  });
  const body = (await response.json()) as { accessToken?: string };
  if (!response.ok || !body.accessToken) {
    throw new Error(`Login failed with status ${response.status}`);
  }
  return body.accessToken;
}

async function firstPractitioner(baseUrl: string): Promise<string> {
  const url = new URL('/v1/practitioners', baseUrl);
  url.searchParams.set('clinicId', clinicId);
  url.searchParams.set('serviceId', serviceId);
  const response = await getOrFail(url);
  const body = (await response.json()) as {
    practitioners?: { id: string }[];
  };
  const id = body.practitioners?.[0]?.id;
  if (!response.ok || !id) {
    throw new Error(
      `Practitioner lookup failed with status ${response.status}`,
    );
  }
  return id;
}

async function firstOpenSlot(
  baseUrl: string,
  practitionerId: string,
): Promise<{ startsAt: string }> {
  const from = new Date();
  const to = new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);
  const url = new URL('/v1/availability', baseUrl);
  url.searchParams.set('practitionerId', practitionerId);
  url.searchParams.set('serviceId', serviceId);
  url.searchParams.set('from', from.toISOString());
  url.searchParams.set('to', to.toISOString());
  const response = await getOrFail(url);
  const body = (await response.json()) as { slots?: { startsAt: string }[] };
  const slot = body.slots?.[0];
  if (!response.ok || !slot) {
    throw new Error(
      `Availability lookup failed with status ${response.status}`,
    );
  }
  return slot;
}

async function postHold(
  baseUrl: string,
  token: string,
  practitionerId: string,
  startsAt: string,
  index: number,
): Promise<number> {
  const response = await getOrFail(`${baseUrl}/v1/holds`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'idempotency-key': `race-${index}-${Date.now()}`,
    },
    body: JSON.stringify({ practitionerId, serviceId, startsAt }),
  });
  return response.status;
}

async function getOrFail(
  url: string | URL,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'connect failed';
    console.error(`API is down (${message}). Start it before this script.`);
    throw new ApiUnreachableError();
  }
}

async function countHeldRows(
  databaseUrl: string,
  practitionerId: string,
  startsAt: string,
): Promise<number> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ held: number }>(
      `SELECT count(*)::int AS held
       FROM time_slots
       WHERE practitioner_id = $1 AND starts_at = $2 AND state = 'held'`,
      [practitionerId, new Date(startsAt)],
    );
    return result.rows[0]?.held ?? 0;
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Race script failed';
  console.error(message);
  process.exit(1);
});
