import { useRef, useState } from 'react';
import { allAppointmentsRange } from './clinicDay';
import { formatClinicRange, formatClinicTime } from './formatWhen';
import {
  DEMO_CLINIC_ID,
  DEMO_LOGINS,
  DEMO_SERVICES,
  DEMO_VISIBLE_SLOTS,
  patientName,
  practitionerName,
  serviceName,
} from './demoClinic';
import { reuseOrCreate } from './submitKey';
import { roleOf } from './tokenRole';

type Practitioner = { id: string; name: string };
type Slot = { startsAt: string; endsAt: string };
type Hold = { id: string; startsAt: string; endsAt: string };
type Appointment = {
  id: string;
  startsAt: string;
  endsAt: string;
  state: 'booked' | 'cancelled';
  version: number;
  patientId: string;
  practitionerId: string;
  serviceId: string;
};

type FailedNotification = {
  id: string;
  appointmentId: string;
  patientId: string;
  practitionerId: string;
  serviceId: string;
  startsAt: string;
  channel: 'email' | 'sms';
  status: 'failed';
  attemptCount: number;
  lastError: string | null;
  correlationId: string;
  createdAt: string;
};

type Problem = { detail?: string };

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

export function App() {
  const [token, setToken] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [practitioners, setPractitioners] = useState<Practitioner[]>([]);
  const [practitionerId, setPractitionerId] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [hold, setHold] = useState<Hold | null>(null);
  const [appointment, setAppointment] = useState<Appointment | null>(null);
  const [rescheduleStartsAt, setRescheduleStartsAt] = useState<string | null>(
    null,
  );
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [failedNotifications, setFailedNotifications] = useState<
    FailedNotification[]
  >([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const holdKey = useRef<string | null>(null);
  const confirmKey = useRef<string | null>(null);
  const rescheduleKey = useRef<string | null>(null);
  const serviceRef = useRef<string | null>(null);
  const practitionerRef = useRef<string | null>(null);
  const startsAtRef = useRef<string | null>(null);

  const role = token ? roleOf(token) : null;

  async function login(kind: 'patient' | 'staff') {
    setError('');
    const result = await callApi('/v1/auth/token', null, {
      method: 'POST',
      body: JSON.stringify(DEMO_LOGINS[kind]),
    });
    const body = result.body as { accessToken?: string; detail?: string };
    if (result.status !== 200 || !body.accessToken) {
      setError(body.detail ?? 'Login failed.');
      return;
    }
    setToken(body.accessToken);
    setMessage(kind === 'staff' ? 'Signed in as staff.' : 'Signed in as Ada.');
    if (kind === 'staff') {
      await Promise.all([
        loadAppointments(body.accessToken),
        loadFailedNotifications(body.accessToken),
      ]);
    }
  }

  async function chooseService(id: string) {
    serviceRef.current = id;
    practitionerRef.current = null;
    startsAtRef.current = null;
    setServiceId(id);
    setPractitionerId(null);
    setSlots([]);
    setStartsAt(null);
    resetBooking();
    const url = new URL('/v1/practitioners', window.location.origin);
    url.searchParams.set('clinicId', DEMO_CLINIC_ID);
    url.searchParams.set('serviceId', id);
    const result = await callApi(`${url.pathname}${url.search}`, token);
    const body = result.body as { practitioners?: Practitioner[] };
    setPractitioners(body.practitioners ?? []);
  }

  async function choosePractitioner(id: string) {
    const chosenService = serviceRef.current;
    if (!chosenService) {
      return;
    }
    practitionerRef.current = id;
    startsAtRef.current = null;
    setPractitionerId(id);
    setStartsAt(null);
    resetBooking();
    const from = new Date();
    const to = new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);
    const url = new URL('/v1/availability', window.location.origin);
    url.searchParams.set('practitionerId', id);
    url.searchParams.set('serviceId', chosenService);
    url.searchParams.set('from', from.toISOString());
    url.searchParams.set('to', to.toISOString());
    const result = await callApi(`${url.pathname}${url.search}`, token);
    const body = result.body as { slots?: Slot[] };
    setSlots((body.slots ?? []).slice(0, DEMO_VISIBLE_SLOTS));
  }

  function resetBooking() {
    holdKey.current = null;
    confirmKey.current = null;
    rescheduleKey.current = null;
    setHold(null);
    setAppointment(null);
    setRescheduleStartsAt(null);
  }

  async function placeHold() {
    const chosenService = serviceRef.current;
    const chosenPractitioner = practitionerRef.current;
    const chosenStart = startsAtRef.current;
    if (!token || !chosenPractitioner || !chosenService || !chosenStart) {
      return;
    }
    const key = reuseOrCreate(holdKey.current, () => crypto.randomUUID());
    holdKey.current = key;
    const result = await callApi('/v1/holds', token, {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({
        practitionerId: chosenPractitioner,
        serviceId: chosenService,
        startsAt: chosenStart,
      }),
    });
    if (result.status !== 200 && result.status !== 201) {
      setError((result.body as Problem).detail ?? 'Hold failed.');
      return;
    }
    setError('');
    setHold(result.body as Hold);
    setMessage(
      result.status === 200
        ? 'Same hold returned. The key was reused.'
        : 'Hold placed.',
    );
  }

  async function confirmHold() {
    if (!token || !hold) {
      return;
    }
    const key = reuseOrCreate(confirmKey.current, () => crypto.randomUUID());
    confirmKey.current = key;
    const result = await callApi('/v1/appointments', token, {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ holdId: hold.id }),
    });
    if (result.status !== 200 && result.status !== 201) {
      setError((result.body as Problem).detail ?? 'Confirm failed.');
      return;
    }
    setError('');
    setAppointment(result.body as Appointment);
    setMessage(
      result.status === 200
        ? 'Same appointment returned. The key was reused.'
        : 'Appointment confirmed.',
    );
  }

  async function cancelAppointment(current: Appointment) {
    if (!token) {
      return;
    }
    const result = await callApi(
      `/v1/appointments/${current.id}?version=${current.version}`,
      token,
      { method: 'DELETE' },
    );
    if (result.status !== 200) {
      setError((result.body as Problem).detail ?? 'Cancel failed.');
      return;
    }
    setError('');
    const cancelled = result.body as Appointment;
    setAppointment(cancelled);
    setRescheduleStartsAt(null);
    setMessage('Appointment cancelled.');
    if (role === 'staff') {
      await loadAppointments(token);
    }
  }

  async function rescheduleAppointment(current: Appointment) {
    if (!token || !rescheduleStartsAt) {
      return;
    }
    const key = reuseOrCreate(rescheduleKey.current, () => crypto.randomUUID());
    rescheduleKey.current = key;
    const result = await callApi(
      `/v1/appointments/${current.id}/reschedule`,
      token,
      {
        method: 'POST',
        headers: { 'idempotency-key': key },
        body: JSON.stringify({
          startsAt: rescheduleStartsAt,
          version: current.version,
        }),
      },
    );
    if (result.status !== 200) {
      setError((result.body as Problem).detail ?? 'Reschedule failed.');
      return;
    }
    setError('');
    rescheduleKey.current = null;
    const moved = result.body as Appointment;
    setAppointment(moved);
    setRescheduleStartsAt(null);
    setMessage(
      `Appointment rescheduled to ${formatClinicTime(moved.startsAt)}.`,
    );
    if (practitionerRef.current && serviceRef.current) {
      const from = new Date();
      const to = new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);
      const url = new URL('/v1/availability', window.location.origin);
      url.searchParams.set('practitionerId', practitionerRef.current);
      url.searchParams.set('serviceId', serviceRef.current);
      url.searchParams.set('from', from.toISOString());
      url.searchParams.set('to', to.toISOString());
      const availability = await callApi(`${url.pathname}${url.search}`, token);
      const body = availability.body as { slots?: Slot[] };
      setSlots((body.slots ?? []).slice(0, DEMO_VISIBLE_SLOTS));
    }
  }

  async function loadAppointments(accessToken: string) {
    const range = allAppointmentsRange(new Date());
    const url = new URL('/v1/appointments', window.location.origin);
    url.searchParams.set('from', range.from.toISOString());
    url.searchParams.set('to', range.to.toISOString());
    const result = await callApi(`${url.pathname}${url.search}`, accessToken);
    const body = result.body as {
      appointments?: Appointment[];
      detail?: string;
    };
    if (result.status !== 200) {
      setError(body.detail ?? 'Could not load appointments.');
      return;
    }
    setAppointments(
      (body.appointments ?? []).filter((item) => item.state === 'booked'),
    );
  }

  async function loadFailedNotifications(accessToken: string) {
    const result = await callApi('/v1/notifications/failed', accessToken);
    const body = result.body as {
      notifications?: FailedNotification[];
      detail?: string;
    };
    if (result.status !== 200) {
      setError(body.detail ?? 'Could not load failed notifications.');
      return;
    }
    setFailedNotifications(body.notifications ?? []);
  }

  return (
    <main>
      <h1>BookToday</h1>
      <p className="note">
        A test page for the booking API. <a href="#checks">Open the checks</a>
      </p>
      {!token ? (
        <section>
          <button type="button" onClick={() => void login('patient')}>
            Sign in as Ada
          </button>
          <button type="button" onClick={() => void login('staff')}>
            Sign in as staff
          </button>
        </section>
      ) : null}
      {role === 'patient' ? (
        <section>
          <h2>Service</h2>
          {DEMO_SERVICES.map((service) => (
            <button
              key={service.id}
              type="button"
              aria-pressed={serviceId === service.id}
              onClick={() => void chooseService(service.id)}
            >
              {service.name}
            </button>
          ))}
          <h2>Practitioner</h2>
          {practitioners.map((practitioner) => (
            <button
              key={practitioner.id}
              type="button"
              aria-pressed={practitionerId === practitioner.id}
              onClick={() => void choosePractitioner(practitioner.id)}
            >
              {practitioner.name}
            </button>
          ))}
          <h2>Open times</h2>
          <ul>
            {slots.map((slot) => (
              <li key={slot.startsAt}>
                <button
                  type="button"
                  aria-pressed={startsAt === slot.startsAt}
                  onClick={() => {
                    startsAtRef.current = slot.startsAt;
                    setStartsAt(slot.startsAt);
                    resetBooking();
                  }}
                >
                  {formatClinicRange(slot.startsAt, slot.endsAt)}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => void placeHold()}>
            Hold this time
          </button>
          <button type="button" onClick={() => void confirmHold()}>
            Confirm hold
          </button>
          {appointment ? (
            <button
              type="button"
              onClick={() => void cancelAppointment(appointment)}
            >
              Cancel appointment
            </button>
          ) : null}
          {hold ? <p>Hold {hold.id}</p> : null}
          {appointment ? (
            <p>
              Appointment {appointment.id} is {appointment.state} (
              {formatClinicTime(appointment.startsAt)}), version{' '}
              {appointment.version}.
            </p>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          {message ? <p>{message}</p> : null}
          {appointment && appointment.state === 'booked' ? (
            <div>
              <h3>Reschedule</h3>
              <ul>
                {slots
                  .filter((slot) => slot.startsAt !== appointment.startsAt)
                  .map((slot) => (
                    <li key={slot.startsAt}>
                      <button
                        type="button"
                        aria-pressed={rescheduleStartsAt === slot.startsAt}
                        onClick={() => {
                          rescheduleKey.current = null;
                          setRescheduleStartsAt(slot.startsAt);
                        }}
                      >
                        {formatClinicRange(slot.startsAt, slot.endsAt)}
                      </button>
                    </li>
                  ))}
              </ul>
              <button
                type="button"
                disabled={!rescheduleStartsAt}
                onClick={() => void rescheduleAppointment(appointment)}
              >
                Reschedule appointment
              </button>
            </div>
          ) : null}
        </section>
      ) : null}
      {role === 'staff' ? (
        <section>
          <h2>Appointments</h2>
          <ul>
            {appointments.map((item) => (
              <li key={item.id}>
                {`${formatClinicTime(item.startsAt)}, ${serviceName(item.serviceId)} with ${practitionerName(item.practitionerId)}, booked by ${patientName(item.patientId)} `}
                <button
                  type="button"
                  onClick={() => void cancelAppointment(item)}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
          {appointments.length === 0 ? <p>No appointments.</p> : null}
          <h2>Failed notifications</h2>
          <button
            type="button"
            onClick={() => void loadFailedNotifications(token!)}
          >
            Refresh failed notifications
          </button>
          <ul>
            {failedNotifications.map((item) => (
              <li key={item.id}>
                {`${formatClinicTime(item.startsAt)}, ${serviceName(item.serviceId)} with ${practitionerName(item.practitionerId)} for ${patientName(item.patientId)} (${item.channel}, attempts: ${item.attemptCount})${item.lastError ? ` — ${item.lastError}` : ''}`}
              </li>
            ))}
          </ul>
          {failedNotifications.length === 0 ? (
            <p>No failed notifications.</p>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          {message ? <p>{message}</p> : null}
        </section>
      ) : null}
    </main>
  );
}
