// Fixed demo clinic. Plain passwords are local placeholders, not real credentials.
// .env.example lists the same emails and passwords for the later login issue.

export const DEMO_TIME_ZONE = 'America/Toronto';
export const DEMO_HORIZON_DAYS = 14;
export const DEMO_SLOTS_PER_PRACTITIONER = 10;

export const DEMO_PASSWORDS = {
  staff: 'demo-staff',
  patient: 'demo-patient',
} as const;

export const demoClinic = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'BookToday Demo Clinic',
};

export const demoServices = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    name: 'Intake',
    durationMinutes: 30,
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    name: 'Follow-up',
    durationMinutes: 30,
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    name: 'Consultation',
    durationMinutes: 60,
  },
] as const;

export const demoPractitioners = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    name: 'Nora Chen',
    serviceIds: [demoServices[0].id, demoServices[1].id],
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    name: 'Jonah Blake',
    serviceIds: [demoServices[2].id],
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    name: 'Maya Singh',
    serviceIds: [demoServices[1].id],
  },
] as const;

export const demoUsers = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    email: 'staff@booktoday.local',
    role: 'staff',
    password: DEMO_PASSWORDS.staff,
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    email: 'ada.patient@booktoday.local',
    role: 'patient',
    password: DEMO_PASSWORDS.patient,
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    email: 'ben.patient@booktoday.local',
    role: 'patient',
    password: DEMO_PASSWORDS.patient,
  },
] as const;

// Monday is 1 and Sunday is 0, matching PostgreSQL EXTRACT(DOW).
const WEEKDAYS = [1, 2, 3, 4, 5];
const WINDOWS = [
  { startMinutes: 9 * 60, endMinutes: 12 * 60 },
  { startMinutes: 13 * 60, endMinutes: 17 * 60 },
];

export type WorkingWindow = {
  id: string;
  practitionerId: string;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
};

export function demoWorkingHours(): WorkingWindow[] {
  const rows: WorkingWindow[] = [];
  let n = 1;
  for (const practitioner of demoPractitioners) {
    for (const dayOfWeek of WEEKDAYS) {
      for (const window of WINDOWS) {
        rows.push({
          id: `50000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
          practitionerId: practitioner.id,
          dayOfWeek,
          startMinutes: window.startMinutes,
          endMinutes: window.endMinutes,
        });
        n += 1;
      }
    }
  }
  return rows;
}

export function slotDurationMinutes(practitionerId: string): number {
  const practitioner = demoPractitioners.find(
    (row) => row.id === practitionerId,
  );
  if (!practitioner) {
    throw new Error('Unknown practitioner');
  }
  const durations = practitioner.serviceIds.map((serviceId): number => {
    const service = demoServices.find((row) => row.id === serviceId);
    if (!service) {
      throw new Error('Unknown service');
    }
    return service.durationMinutes;
  });
  return durations.reduce((left, right) => gcd(left, right));
}

export type SlotDraft = {
  startsAt: Date;
  endsAt: Date;
};

type CivilDate = {
  year: number;
  month: number;
  day: number;
};

export function buildSlots(input: {
  windows: WorkingWindow[];
  durationMinutes: number;
  from: Date;
  days: number;
  timeZone: string;
}): SlotDraft[] {
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes <= 0) {
    throw new Error('durationMinutes must be a positive integer');
  }
  const start = civilDate(input.from, input.timeZone);
  const slots: SlotDraft[] = [];
  for (let offset = 0; offset < input.days; offset += 1) {
    const date = addDays(start, offset);
    const dayOfWeek = new Date(
      Date.UTC(date.year, date.month - 1, date.day),
    ).getUTCDay();
    for (const window of input.windows) {
      if (window.dayOfWeek !== dayOfWeek) {
        continue;
      }
      for (
        let cursor = window.startMinutes;
        cursor + input.durationMinutes <= window.endMinutes;
        cursor += input.durationMinutes
      ) {
        slots.push({
          startsAt: zonedTimeToUtc(date, cursor, input.timeZone),
          endsAt: zonedTimeToUtc(
            date,
            cursor + input.durationMinutes,
            input.timeZone,
          ),
        });
      }
    }
  }
  return slots;
}

export function zonedTimeToUtc(
  date: CivilDate,
  minutes: number,
  timeZone: string,
): Date {
  const desired = Date.UTC(
    date.year,
    date.month - 1,
    date.day,
    Math.floor(minutes / 60),
    minutes % 60,
    0,
  );
  let utc = desired;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = wallTimeAsUtc(new Date(utc), timeZone);
    utc += desired - local;
  }
  return new Date(utc);
}

function civilDate(instant: Date, timeZone: string): CivilDate {
  const parts = wallParts(instant, timeZone);
  return { year: parts.year, month: parts.month, day: parts.day };
}

function addDays(date: CivilDate, days: number): CivilDate {
  const shifted = new Date(
    Date.UTC(date.year, date.month - 1, date.day + days),
  );
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function wallTimeAsUtc(instant: Date, timeZone: string): number {
  const parts = wallParts(instant, timeZone);
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
}

function wallParts(
  instant: Date,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(formatted.find((part) => part.type === type)?.value);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
}

function gcd(left: number, right: number): number {
  return right === 0 ? left : gcd(right, left % right);
}
