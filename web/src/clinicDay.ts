export function clinicDayRange(
  now: Date,
  timeZone = 'America/Toronto',
): { from: Date; to: Date } {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const noonUtc = new Date(`${day}T12:00:00.000Z`);
  const hourText = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(noonUtc);
  const hour = Number(hourText) === 24 ? 0 : Number(hourText);
  const from = new Date(noonUtc.getTime() - hour * 60 * 60 * 1000);
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function allAppointmentsRange(now: Date): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - YEAR_MS),
    to: new Date(now.getTime() + YEAR_MS),
  };
}
