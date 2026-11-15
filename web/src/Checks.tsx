import { useState } from 'react';
import { allAppointmentsRange } from './clinicDay';
import {
  DEMO_LOGINS,
  DEMO_PRACTITIONERS,
  DEMO_SERVICES,
  patientName,
  practitionerName,
  serviceName,
} from './demoClinic';
import { formatClinicTime } from './formatWhen';

type Problem = { code?: string; detail?: string };
type Appointment = {
  id: string;
  version: number;
  state: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
};
type SavedBooking = {
  holdId: string;
  confirmKey: string;
  appointmentId: string;
  version: number;
  startsAt: string;
};
type CheckLine = { title: string; ok: boolean; text: string };

const INTAKE = DEMO_SERVICES[0].id;
const NORA = DEMO_PRACTITIONERS[0].id;

async function callApi(
  path: string,
  token: string | null,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const headers = new Headers(init.headers);
  if (init.body) {
    headers.set('content-type', 'application/json');
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }
  const response = await fetch(path, { ...init, headers });
  const body = (await response.json().catch(() => ({}))) as unknown;
  return { status: response.status, body };
}

async function signIn(email: string, password: string): Promise<string> {
  const result = await callApi('/v1/auth/token', null, {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const body = result.body as { accessToken?: string; detail?: string };
  if (result.status !== 200 || !body.accessToken) {
    throw new Error(body.detail ?? `Login failed (${result.status}).`);
  }
  return body.accessToken;
}

async function firstOpenSlot(): Promise<string> {
  const from = new Date();
  const to = new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);
  const url = new URL('/v1/availability', window.location.origin);
  url.searchParams.set('practitionerId', NORA);
  url.searchParams.set('serviceId', INTAKE);
  url.searchParams.set('from', from.toISOString());
  url.searchParams.set('to', to.toISOString());
  const result = await callApi(`${url.pathname}${url.search}`, null);
  const slots = (result.body as { slots?: { startsAt: string }[] }).slots ?? [];
  const startsAt = slots[0]?.startsAt;
  if (!startsAt) {
    throw new Error('No open Intake time with Nora Chen in the next 14 days.');
  }
  return startsAt;
}

function problemText(status: number, body: unknown): string {
  const problem = body as Problem;
  return [String(status), problem.code, problem.detail]
    .filter(Boolean)
    .join(' ');
}

function line(title: string, ok: boolean, text: string): CheckLine {
  return { title, ok, text };
}

async function checkUnauthorized(): Promise<CheckLine> {
  const result = await callApi('/v1/holds', null, {
    method: 'POST',
    headers: { 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({
      practitionerId: NORA,
      serviceId: INTAKE,
      startsAt: '2026-11-16T15:00:00.000Z',
    }),
  });
  const problem = result.body as Problem;
  const ok = result.status === 401 && problem.code === 'unauthorized';
  return line(
    'Missing token',
    ok,
    ok
      ? '401 unauthorized. The body was valid, and there was no token.'
      : problemText(result.status, result.body),
  );
}

async function checkBook(): Promise<{
  line: CheckLine;
  saved: SavedBooking | null;
}> {
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  const startsAt = await firstOpenSlot();
  const held = await callApi('/v1/holds', ada, {
    method: 'POST',
    headers: { 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({
      practitionerId: NORA,
      serviceId: INTAKE,
      startsAt,
    }),
  });
  const hold = held.body as { id?: string };
  if ((held.status !== 201 && held.status !== 200) || !hold.id) {
    return {
      line: line('Book a time', false, problemText(held.status, held.body)),
      saved: null,
    };
  }
  const confirmKey = crypto.randomUUID();
  const confirmed = await callApi('/v1/appointments', ada, {
    method: 'POST',
    headers: { 'idempotency-key': confirmKey },
    body: JSON.stringify({ holdId: hold.id }),
  });
  const appointment = confirmed.body as Appointment;
  const ok = confirmed.status === 201 && appointment.state === 'booked';
  return {
    line: line(
      'Book a time',
      ok,
      ok
        ? `201. Ada booked Intake with Nora Chen, ${formatClinicTime(startsAt)}. Appointment ${appointment.id}.`
        : problemText(confirmed.status, confirmed.body),
    ),
    saved: ok
      ? {
          holdId: hold.id,
          confirmKey,
          appointmentId: appointment.id,
          version: appointment.version,
          startsAt,
        }
      : null,
  };
}

async function checkReplay(saved: SavedBooking): Promise<CheckLine> {
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  const result = await callApi('/v1/appointments', ada, {
    method: 'POST',
    headers: { 'idempotency-key': saved.confirmKey },
    body: JSON.stringify({ holdId: saved.holdId }),
  });
  const appointment = result.body as Appointment;
  const ok = result.status === 200 && appointment.id === saved.appointmentId;
  return line(
    'Confirm again',
    ok,
    ok
      ? `200. Same appointment ${appointment.id} came back. A second one was not created.`
      : problemText(result.status, result.body),
  );
}

async function checkHidden(saved: SavedBooking): Promise<CheckLine> {
  const ben = await signIn(DEMO_LOGINS.ben.email, DEMO_LOGINS.ben.password);
  const result = await callApi(`/v1/appointments/${saved.appointmentId}`, ben);
  const problem = result.body as Problem;
  const ok = result.status === 404 && problem.code === 'not_found';
  return line(
    'Ben reads Ada’s appointment',
    ok,
    ok
      ? '404 not_found. Ben is in the same clinic, and the API does not return 403.'
      : problemText(result.status, result.body),
  );
}

async function checkStaff(): Promise<CheckLine> {
  const staff = await signIn(
    DEMO_LOGINS.staff.email,
    DEMO_LOGINS.staff.password,
  );
  const range = allAppointmentsRange(new Date());
  const url = new URL('/v1/appointments', window.location.origin);
  url.searchParams.set('from', range.from.toISOString());
  url.searchParams.set('to', range.to.toISOString());
  const result = await callApi(`${url.pathname}${url.search}`, staff);
  if (result.status !== 200) {
    return line('Staff list', false, problemText(result.status, result.body));
  }
  const appointments = (
    (result.body as { appointments?: Appointment[] }).appointments ?? []
  ).filter((item) => item.state === 'booked');
  const rows = appointments
    .slice(0, 8)
    .map(
      (item) =>
        `${formatClinicTime(item.startsAt)}, ${serviceName(item.serviceId)} with ${practitionerName(item.practitionerId)}, booked by ${patientName(item.patientId)}`,
    );
  const extra =
    appointments.length > rows.length
      ? `\nand ${appointments.length - rows.length} more`
      : '';
  return line(
    'Staff list',
    true,
    appointments.length === 0
      ? '200. No booked appointments.'
      : `200. ${appointments.length} booked.\n${rows.join('\n')}${extra}`,
  );
}

async function checkCancel(saved: SavedBooking): Promise<CheckLine> {
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  const result = await callApi(
    `/v1/appointments/${saved.appointmentId}?version=${saved.version}`,
    ada,
    { method: 'DELETE' },
  );
  const appointment = result.body as Appointment;
  const ok = result.status === 200 && appointment.state === 'cancelled';
  return line(
    'Cancel',
    ok,
    ok
      ? `200. Appointment ${appointment.id} is cancelled. The time is open again.`
      : problemText(result.status, result.body),
  );
}

function describeRace(output: string): CheckLine {
  const created = /status 201: (\d+)/.exec(output);
  const held = /held rows: (\d+)/.exec(output);
  const createdCount = created ? Number(created[1]) : 0;
  const heldCount = held ? Number(held[1]) : null;
  if (createdCount === 1 && heldCount === 1) {
    return line(
      '50 holds at once',
      true,
      `Protected. One caller got 201 and the other forty-nine were rejected. One held row.\n${output}`,
    );
  }
  if (createdCount > 1 && heldCount === 1) {
    return line(
      '50 holds at once',
      true,
      `Naive. ${createdCount} callers got 201. One held row is left.\n${output}`,
    );
  }
  return line(
    '50 holds at once',
    false,
    output || 'The race script produced no output.',
  );
}

async function checkRace(): Promise<CheckLine> {
  const response = await fetch('/demo/race', { method: 'POST' });
  if (!response.ok) {
    return line(
      '50 holds at once',
      false,
      'The page dev server did not answer. Start it with npm.cmd run dev --prefix web.',
    );
  }
  const body = (await response.json()) as {
    exitCode?: number;
    output?: string;
  };
  const output = body.output ?? '';
  if (body.exitCode !== 0) {
    return line('50 holds at once', false, output || 'The race script failed.');
  }
  return describeRace(output);
}

export function Checks() {
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedBooking | null>(null);
  const [lines, setLines] = useState<CheckLine[]>([]);

  async function login(kind: keyof typeof DEMO_LOGINS, label: string) {
    setBusy(true);
    try {
      await signIn(DEMO_LOGINS[kind].email, DEMO_LOGINS[kind].password);
      setWho(label);
    } catch (error) {
      setLines((current) => [
        ...current,
        line(
          'Sign in',
          false,
          error instanceof Error ? error.message : 'Login failed.',
        ),
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function run(
    action: () => Promise<CheckLine>,
  ): Promise<CheckLine | null> {
    setBusy(true);
    try {
      const entry = await action();
      setLines((current) => [...current, entry]);
      return entry;
    } catch (error) {
      setLines((current) => [
        ...current,
        line(
          'Check',
          false,
          error instanceof Error ? error.message : 'The API did not answer.',
        ),
      ]);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function book() {
    setBusy(true);
    try {
      const booked = await checkBook();
      setSaved(booked.saved);
      setLines((current) => [...current, booked.line]);
    } catch (error) {
      setLines((current) => [
        ...current,
        line(
          'Book a time',
          false,
          error instanceof Error ? error.message : 'The API did not answer.',
        ),
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function runAll() {
    setBusy(true);
    setLines([]);
    const next: CheckLine[] = [];
    try {
      next.push(await checkUnauthorized());
      setLines([...next]);
      const booked = await checkBook();
      setSaved(booked.saved);
      next.push(booked.line);
      setLines([...next]);
      if (booked.saved) {
        next.push(await checkReplay(booked.saved));
        setLines([...next]);
        next.push(await checkHidden(booked.saved));
        setLines([...next]);
        next.push(await checkStaff());
        setLines([...next]);
        const cancelled = await checkCancel(booked.saved);
        if (cancelled.ok) {
          setSaved(null);
        }
        next.push(cancelled);
        setLines([...next]);
      }
    } catch (error) {
      next.push(
        line(
          'Stopped',
          false,
          error instanceof Error ? error.message : 'The API did not answer.',
        ),
      );
      setLines([...next]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>BookToday checks</h1>
      <p className="note">
        Sign in, then press a button. Each one calls the API and prints the
        status. <a href="#">Back to booking</a>
      </p>
      {!who ? (
        <section>
          <button
            type="button"
            disabled={busy}
            onClick={() => void login('patient', 'Ada')}
          >
            Sign in as Ada
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void login('ben', 'Ben')}
          >
            Sign in as Ben
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void login('staff', 'staff')}
          >
            Sign in as staff
          </button>
        </section>
      ) : (
        <section>
          <p>Signed in as {who}.</p>
          <button type="button" disabled={busy} onClick={() => void runAll()}>
            Run all except the race
          </button>
          <h2>One at a time</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkUnauthorized)}
          >
            Missing token
          </button>
          <button type="button" disabled={busy} onClick={() => void book()}>
            Book the next open time
          </button>
          <button
            type="button"
            disabled={busy || !saved}
            onClick={() => void run(() => checkReplay(saved!))}
          >
            Confirm that booking again
          </button>
          <button
            type="button"
            disabled={busy || !saved}
            onClick={() => void run(() => checkHidden(saved!))}
          >
            Read it as Ben
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkStaff)}
          >
            Show the staff list
          </button>
          <button
            type="button"
            disabled={busy || !saved}
            onClick={() =>
              void run(() => checkCancel(saved!)).then((entry) => {
                if (entry?.ok) {
                  setSaved(null);
                }
              })
            }
          >
            Cancel that booking
          </button>
          <h2>Race</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkRace)}
          >
            Send 50 holds at once
          </button>
          <p className="note">
            This uses the same script as <code>npm.cmd run race:holds</code>.
            Protected mode prints one 201 and forty-nine 409s. Naive mode prints
            many 201s. Either way, one held row is left. Switch mode by
            restarting Docker with <code>HOLDS_LOCKING</code>.
          </p>
          <h2>Restart</h2>
          <p className="note">
            Killing the containers is a terminal command, because this page
            cannot stop Docker. With the stack running:{' '}
            <code>npx.cmd tsx scripts/restart-demo.ts</code>
          </p>
        </section>
      )}
      {lines.length > 0 ? (
        <section>
          <h2>Results</h2>
          {lines.map((entry, index) => (
            <article
              key={`${entry.title}-${index}`}
              className={entry.ok ? 'result ok' : 'result bad'}
            >
              <h3>
                {entry.ok ? 'Passed' : 'Failed'}: {entry.title}
              </h3>
              <pre>{entry.text}</pre>
            </article>
          ))}
        </section>
      ) : null}
    </main>
  );
}
