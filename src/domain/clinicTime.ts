// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

const WEEKDAYS: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export type WallClock = {
  dayOfWeek: number;
  minutes: number;
  seconds: number;
};

export function wallClock(instant: Date, timeZone: string): WallClock {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    formatted.find((item) => item.type === type)?.value ?? '';
  const weekday = WEEKDAYS[part('weekday')];
  if (weekday === undefined) {
    throw new Error('Could not read the clinic weekday');
  }
  let hour = Number(part('hour'));
  if (hour === 24) {
    hour = 0;
  }
  return {
    dayOfWeek: weekday,
    minutes: hour * 60 + Number(part('minute')),
    seconds: Number(part('second')),
  };
}
