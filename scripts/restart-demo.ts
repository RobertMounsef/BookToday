/**
 * Create one hold, kill the API and database containers, start them again,
 * and read the same row from Postgres.
 *
 * From the repo root, after `docker compose up --build`:
 *
 *   npx tsx scripts/restart-demo.ts
 *
 * The printed SQL is the live result of this run. Copy it into docs/RESTART.md
 * under Output. Do not invent a transcript.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const clinicId = '10000000-0000-4000-8000-000000000001';
const serviceId = '20000000-0000-4000-8000-000000000001';
const baseUrl = process.env.API_URL ?? 'http://localhost:3000';

async function main(): Promise<void> {
  const token = await login();
  const practitionerId = await firstPractitioner();
  const startsAt = await firstOpenSlot(practitionerId);
  const hold = await createHold(token, practitionerId, startsAt);
  console.log(`created hold ${hold.id} for ${hold.startsAt}`);
  console.log('before kill:');
  console.log(await readHold(hold.id));

  await compose('kill', 'api', 'db');
  console.log('killed api and db');
  await compose('up', '-d');
  await waitForApi();
  console.log('after docker compose up:');
  const after = await readHold(hold.id);
  console.log(after);
  if (!after.includes(hold.id)) {
    throw new Error('The hold was not in Postgres after the restart.');
  }
  console.log(
    'The same hold is still in Postgres. It lives in the database volume, not in process memory.',
  );
}

async function login(): Promise<string> {
  const response = await fetch(`${baseUrl}/v1/auth/token`, {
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

async function firstPractitioner(): Promise<string> {
  const url = new URL('/v1/practitioners', baseUrl);
  url.searchParams.set('clinicId', clinicId);
  url.searchParams.set('serviceId', serviceId);
  const response = await fetch(url);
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

async function firstOpenSlot(practitionerId: string): Promise<string> {
  const from = new Date();
  const to = new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);
  const url = new URL('/v1/availability', baseUrl);
  url.searchParams.set('practitionerId', practitionerId);
  url.searchParams.set('serviceId', serviceId);
  url.searchParams.set('from', from.toISOString());
  url.searchParams.set('to', to.toISOString());
  const response = await fetch(url);
  const body = (await response.json()) as { slots?: { startsAt: string }[] };
  const startsAt = body.slots?.[0]?.startsAt;
  if (!response.ok || !startsAt) {
    throw new Error(
      `Availability lookup failed with status ${response.status}`,
    );
  }
  return startsAt;
}

async function createHold(
  token: string,
  practitionerId: string,
  startsAt: string,
): Promise<{ id: string; startsAt: string }> {
  const response = await fetch(`${baseUrl}/v1/holds`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'idempotency-key': `restart-${Date.now()}`,
    },
    body: JSON.stringify({ practitionerId, serviceId, startsAt }),
  });
  const body = (await response.json()) as { id?: string; startsAt?: string };
  if (!response.ok || !body.id || !body.startsAt) {
    throw new Error(`Hold failed with status ${response.status}`);
  }
  return { id: body.id, startsAt: body.startsAt };
}

async function readHold(id: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new Error('Hold id was not a uuid.');
  }
  const { stdout } = await compose(
    'exec',
    '-T',
    'db',
    'psql',
    '-U',
    process.env.POSTGRES_USER ?? 'booktoday',
    '-d',
    process.env.POSTGRES_DB ?? 'booktoday',
    '-c',
    `SELECT id, state FROM time_slots WHERE id = '${id}';`,
  );
  return stdout.trim();
}

async function waitForApi(): Promise<void> {
  const url = new URL('/v1/practitioners', baseUrl);
  url.searchParams.set('clinicId', clinicId);
  url.searchParams.set('serviceId', serviceId);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {
      // The containers are still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('The API did not come back after docker compose up.');
}

async function compose(...args: string[]): Promise<{ stdout: string }> {
  const { stdout } = await execFileAsync('docker', ['compose', ...args], {
    cwd: process.cwd(),
  });
  return { stdout };
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Restart demo failed';
  console.error(message);
  process.exit(1);
});
