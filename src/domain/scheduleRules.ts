// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import { wallClock } from './clinicTime';
import type { ProblemCode } from './errors';

export type WorkingWindow = {
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
};

export type Schedule = {
  offersService: boolean;
  timeZone: string;
  durationMinutes: number;
  windows: WorkingWindow[];
};

export function classifyStart(
  startsAt: Date,
  schedule: Schedule,
): ProblemCode | null {
  if (!schedule.offersService || schedule.durationMinutes <= 0) {
    return 'service_not_offered_by_practitioner';
  }
  const wall = wallClock(startsAt, schedule.timeZone);
  const windows = schedule.windows.filter(
    (window) => window.dayOfWeek === wall.dayOfWeek,
  );
  const fits = windows.filter(
    (window) =>
      wall.minutes >= window.startMinutes &&
      wall.minutes + schedule.durationMinutes <= window.endMinutes,
  );
  if (fits.length === 0) {
    const startsInside = windows.some(
      (window) =>
        wall.minutes >= window.startMinutes && wall.minutes < window.endMinutes,
    );
    return startsInside ? 'start_not_on_boundary' : 'outside_working_hours';
  }
  if (wall.seconds !== 0) {
    return 'start_not_on_boundary';
  }
  const aligned = fits.some(
    (window) =>
      (wall.minutes - window.startMinutes) % schedule.durationMinutes === 0,
  );
  return aligned ? null : 'start_not_on_boundary';
}
