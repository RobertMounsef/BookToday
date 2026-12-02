import { useEffect, useState } from 'react';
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
import { raceVerdict } from './raceVerdict';

type Problem = { code?: string; detail?: string };
type Appointment = {
  id: string;
  version: number;
  state: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
  preferredChannel?: string;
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
const OTHER_CLINIC = '10000000-0000-4000-8000-000000000099';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ApiResult = {
  status: number;
  body: unknown;
  correlationId: string | null;
  retryAfter: string | null;
};

async function callApi(
  path: string,
  token: string | null,
  init: RequestInit = {},
): Promise<ApiResult> {
  const headers = new Headers(init.headers);
  if (init.body) {
    headers.set('content-type', 'application/json');
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  const body = (await response.json().catch(() => ({}))) as unknown;
  return {
    status: response.status,
    body,
    correlationId: response.headers.get('x-correlation-id'),
    retryAfter: response.headers.get('retry-after'),
  };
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

async function checkStaff(appointmentId: string): Promise<CheckLine> {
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
  const listed = rows.join('\n');
  const found = appointments.some((item) => item.id === appointmentId);
  return line(
    'Staff list',
    found,
    found
      ? `200. Appointment ${appointmentId} is on the staff list.\n${listed}${extra}`
      : `The staff list did not include ${appointmentId}.\n${listed || 'No booked appointments.'}${extra}`,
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

async function checkHealth(): Promise<CheckLine> {
  const live = await callApi('/healthz', null);
  const ready = await callApi('/readyz', null);
  const liveBody = live.body as { status?: string };
  const readyBody = ready.body as { status?: string };
  const ok =
    live.status === 200 &&
    liveBody.status === 'ok' &&
    ready.status === 200 &&
    readyBody.status === 'ready';
  return line(
    'Health',
    ok,
    ok
      ? '200 from /healthz and /readyz. Neither call sent a token.'
      : `Liveness ${problemText(live.status, live.body)}. Readiness ${problemText(ready.status, ready.body)}.`,
  );
}

async function checkCorrelation(): Promise<CheckLine> {
  const result = await callApi('/v1/holds', null, {
    method: 'POST',
    headers: { 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({
      practitionerId: NORA,
      serviceId: INTAKE,
      startsAt: '2026-11-16T15:00:00.000Z',
    }),
  });
  const problem = result.body as Problem & { correlationId?: string };
  const ok =
    result.status === 401 &&
    problem.correlationId === result.correlationId &&
    UUID_PATTERN.test(problem.correlationId ?? '') &&
    problem.correlationId !== 'pending';
  return line(
    'Correlation id',
    ok,
    ok
      ? `The error body and the X-Correlation-Id header are both ${problem.correlationId}.`
      : problemText(result.status, result.body),
  );
}

async function holdAndConfirm(
  token: string,
  preferredChannel?: 'sms',
): Promise<{ status: number; body: unknown }> {
  const startsAt = await firstOpenSlot();
  const held = await callApi('/v1/holds', token, {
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
    return held;
  }
  const body = preferredChannel
    ? { holdId: hold.id, preferredChannel }
    : { holdId: hold.id };
  return callApi('/v1/appointments', token, {
    method: 'POST',
    headers: { 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(body),
  });
}

async function checkPreferredChannel(): Promise<CheckLine> {
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  const sms = await holdAndConfirm(ada, 'sms');
  const smsAppointment = sms.body as Appointment;
  const email = await holdAndConfirm(ada);
  const emailAppointment = email.body as Appointment;
  const ok =
    sms.status === 201 &&
    smsAppointment.preferredChannel === 'sms' &&
    email.status === 201 &&
    emailAppointment.preferredChannel === 'email';
  return line(
    'Notification channel',
    ok,
    ok
      ? `201. Appointment ${smsAppointment.id} stored sms. Appointment ${emailAppointment.id} left the field out and stored email.`
      : `SMS ${problemText(sms.status, sms.body)}. Email ${problemText(email.status, email.body)}.`,
  );
}

async function checkReschedule(saved: SavedBooking): Promise<{
  line: CheckLine;
  saved: SavedBooking;
}> {
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  const startsAt = await firstOpenSlot();
  if (startsAt === saved.startsAt) {
    return {
      line: line(
        'Reschedule',
        false,
        'The only open time is the one this appointment already has.',
      ),
      saved,
    };
  }
  const moved = await callApi(
    `/v1/appointments/${saved.appointmentId}/reschedule`,
    ada,
    {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ startsAt, version: saved.version }),
    },
  );
  const appointment = moved.body as Appointment;
  const movedOk =
    moved.status === 200 &&
    appointment.startsAt === startsAt &&
    appointment.state === 'booked' &&
    appointment.version === saved.version + 1;
  const stale = await callApi(
    `/v1/appointments/${saved.appointmentId}/reschedule`,
    ada,
    {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ startsAt, version: saved.version }),
    },
  );
  const staleProblem = stale.body as Problem;
  const staleOk =
    stale.status === 409 && staleProblem.code === 'stale_appointment';
  const ok = movedOk && staleOk;
  return {
    line: line(
      'Reschedule',
      ok,
      ok
        ? `200. Moved to ${formatClinicTime(startsAt)}, version ${appointment.version}. Sending the old version came back 409 stale_appointment.`
        : `Move ${problemText(moved.status, moved.body)}. Old version ${problemText(stale.status, stale.body)}.`,
    ),
    saved: movedOk
      ? { ...saved, version: appointment.version, startsAt }
      : saved,
  };
}

async function checkFailedNotifications(): Promise<CheckLine> {
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  const patient = await callApi('/v1/notifications/failed', ada);
  const patientProblem = patient.body as Problem;
  const staff = await signIn(
    DEMO_LOGINS.staff.email,
    DEMO_LOGINS.staff.password,
  );
  const list = await callApi('/v1/notifications/failed', staff);
  const rows = (list.body as { notifications?: unknown[] }).notifications ?? [];
  const otherClinic = await callApi(
    `/v1/notifications/failed?clinicId=${OTHER_CLINIC}`,
    staff,
  );
  const otherProblem = otherClinic.body as Problem;
  const ok =
    patient.status === 404 &&
    patientProblem.code === 'not_found' &&
    list.status === 200 &&
    Array.isArray(rows) &&
    otherClinic.status === 404 &&
    otherProblem.code === 'not_found';
  return line(
    'Failed notifications',
    ok,
    ok
      ? `Staff received 200 and ${rows.length} failed row${rows.length === 1 ? '' : 's'}. Ada and a staff request for another clinic both received 404 not_found.`
      : `Ada ${problemText(patient.status, patient.body)}. Staff ${problemText(list.status, list.body)}. Other clinic ${problemText(otherClinic.status, otherClinic.body)}.`,
  );
}

async function checkRateLimit(): Promise<CheckLine> {
  const before = await readRateLimit();
  if (before === false) {
    await writeRateLimit(true);
  }
  const ada = await signIn(
    DEMO_LOGINS.patient.email,
    DEMO_LOGINS.patient.password,
  );
  let limited: ApiResult | null = null;
  for (let attempt = 1; attempt <= 15; attempt += 1) {
    const result = await callApi('/v1/holds', ada, {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({
        practitionerId: NORA,
        serviceId: INTAKE,
        startsAt: '2026-01-12T03:00:00.000Z',
      }),
    });
    if (result.status === 429) {
      limited = result;
      break;
    }
  }
  const problem = limited?.body as Problem | undefined;
  const ok = limited?.status === 429 && problem?.code === 'rate_limited';
  if (before === false) {
    await writeRateLimit(false);
  }
  return line(
    'Hold rate limit',
    ok,
    ok
      ? `429 rate_limited. The request past the per-minute hold limit did not place a hold.${limited?.retryAfter ? ` Retry-After is ${limited.retryAfter} seconds.` : ''}`
      : 'Fifteen hold requests stayed under the limit. Put HOLD_RATE_LIMIT_PER_MIN back to 10 and start the API again.',
  );
}

function describeRace(output: string): CheckLine {
  const verdict = raceVerdict(output);
  return line(
    '50 holds at once',
    verdict.ok,
    verdict.ok ? `${verdict.summary}\n${output}` : verdict.summary,
  );
}

async function readRateLimit(): Promise<boolean | null> {
  const staff = await signIn(
    DEMO_LOGINS.staff.email,
    DEMO_LOGINS.staff.password,
  );
  const result = await callApi('/demo/rate-limit', staff);
  const enabled = (result.body as { enabled?: boolean }).enabled;
  if (result.status !== 200 || typeof enabled !== 'boolean') {
    return null;
  }
  return enabled;
}

async function writeRateLimit(enabled: boolean): Promise<boolean> {
  const staff = await signIn(
    DEMO_LOGINS.staff.email,
    DEMO_LOGINS.staff.password,
  );
  const result = await callApi('/demo/rate-limit', staff, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  });
  return result.status === 200;
}

async function checkRace(): Promise<CheckLine> {
  const before = await readRateLimit();
  if (before === null) {
    return line(
      '50 holds at once',
      false,
      'The rate-limit switch is not available. Restart the API with docker compose up --build, then try again.',
    );
  }
  if (before) {
    const paused = await writeRateLimit(false);
    if (!paused) {
      return line(
        '50 holds at once',
        false,
        'Could not turn the rate limit off for the race.',
      );
    }
  }
  try {
    return await runRace();
  } finally {
    if (before) {
      await writeRateLimit(true);
    }
  }
}

async function runRace(): Promise<CheckLine> {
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
  const [rateLimitOn, setRateLimitOn] = useState(true);

  useEffect(() => {
    if (!who) {
      return;
    }
    void readRateLimit().then((enabled) => {
      if (enabled !== null) {
        setRateLimitOn(enabled);
      }
    });
  }, [who]);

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
      next.push(await checkHealth());
      setLines([...next]);
      next.push(await checkCorrelation());
      setLines([...next]);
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
        next.push(await checkStaff(booked.saved.appointmentId));
        setLines([...next]);
        next.push(await checkPreferredChannel());
        setLines([...next]);
        const moved = await checkReschedule(booked.saved);
        setSaved(moved.saved);
        next.push(moved.line);
        setLines([...next]);
        next.push(await checkFailedNotifications());
        setLines([...next]);
        const cancelled = await checkCancel(moved.saved);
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
        Sign in to unlock the checks. Each check signs in as the account it
        needs. Ada books, Ben reads that appointment, and staff lists it.{' '}
        <a href="#">Back to booking</a>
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
          <p>
            Unlocked as {who}. The buttons still sign in as Ada, Ben, or staff
            on their own.
          </p>
          <button type="button" disabled={busy} onClick={() => void runAll()}>
            Run all except the race and the rate limit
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
            disabled={busy || !saved}
            onClick={() => void run(() => checkStaff(saved!.appointmentId))}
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
          <h2>Health, messages, and reschedule</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkHealth)}
          >
            Check health
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkCorrelation)}
          >
            Check the correlation id
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkPreferredChannel)}
          >
            Book with sms and with email
          </button>
          <button
            type="button"
            disabled={busy || !saved}
            onClick={() =>
              void (async () => {
                if (!saved) {
                  return;
                }
                setBusy(true);
                try {
                  const moved = await checkReschedule(saved);
                  setSaved(moved.saved);
                  setLines((current) => [...current, moved.line]);
                } catch (error) {
                  setLines((current) => [
                    ...current,
                    line(
                      'Reschedule',
                      false,
                      error instanceof Error
                        ? error.message
                        : 'The API did not answer.',
                    ),
                  ]);
                } finally {
                  setBusy(false);
                }
              })()
            }
          >
            Reschedule that booking
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkFailedNotifications)}
          >
            List failed notifications
          </button>
          <h2>Rate limit</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void (async () => {
                setBusy(true);
                try {
                  const next = !rateLimitOn;
                  const savedSetting = await writeRateLimit(next);
                  if (!savedSetting) {
                    setLines((current) => [
                      ...current,
                      line(
                        'Rate limit switch',
                        false,
                        'Could not change the rate limit. Restart the API with docker compose up --build.',
                      ),
                    ]);
                    return;
                  }
                  setRateLimitOn(next);
                  setLines((current) => [
                    ...current,
                    line(
                      'Rate limit switch',
                      true,
                      next
                        ? 'Rate limit is on. Holds stop after about 10 per minute.'
                        : 'Rate limit is off. The 50-hold race can finish.',
                    ),
                  ]);
                } finally {
                  setBusy(false);
                }
              })()
            }
          >
            {rateLimitOn ? 'Turn rate limit off' : 'Turn rate limit on'}
          </button>
          <p className="note">
            Rate limit is {rateLimitOn ? 'on' : 'off'}. Staff is the only role
            that can change it.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(checkRateLimit)}
          >
            Cross the hold limit
          </button>
          <p className="note">
            Sends holds until the API answers 429. The default limit is 10 per
            minute. Wait a minute before booking again. The times used here are
            outside working hours, so none of them become a real hold.
          </p>
          <h2>Race</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(checkRace).then(() =>
                readRateLimit().then((enabled) => {
                  if (enabled !== null) {
                    setRateLimitOn(enabled);
                  }
                }),
              )
            }
          >
            Send 50 holds at once
          </button>
          <p className="note">
            This uses the same script as <code>npm.cmd run race:holds</code>.
            The button turns the rate limit off for the run, then puts it back,
            so protected mode can print one 201 and forty-nine 409s. Leave the
            switch off if you run that script from a terminal. Naive mode prints
            fifty 201s and one held row. Switch that mode by restarting Docker
            with <code>HOLDS_LOCKING</code>.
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
