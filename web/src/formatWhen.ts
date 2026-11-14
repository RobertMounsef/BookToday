const TIME_ZONE = 'America/Toronto';

type WhenParts = {
  weekday: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  dayPeriod: string;
};

function parts(iso: string): WhenParts {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h12',
  }).formatToParts(new Date(iso));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    formatted.find((part) => part.type === type)?.value ?? '';
  return {
    weekday: value('weekday'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    dayPeriod: value('dayPeriod').toUpperCase(),
  };
}

function clock(when: WhenParts): string {
  return `${when.hour}:${when.minute} ${when.dayPeriod}`;
}

export function formatClinicTime(iso: string): string {
  const when = parts(iso);
  return `${when.weekday}, ${when.month} ${when.day}, ${clock(when)}`;
}

export function formatClinicRange(startsAt: string, endsAt: string): string {
  const start = parts(startsAt);
  const end = parts(endsAt);
  const sameDay =
    start.weekday === end.weekday &&
    start.month === end.month &&
    start.day === end.day;
  if (sameDay) {
    return `${start.weekday}, ${start.month} ${start.day}, ${clock(start)} to ${clock(end)}`;
  }
  return `${formatClinicTime(startsAt)} to ${formatClinicTime(endsAt)}`;
}
