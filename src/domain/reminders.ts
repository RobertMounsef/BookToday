import { randomUUID } from 'node:crypto';
import type { NotificationChannel, NotificationDraft } from './outbox';

export const DEFAULT_REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_REMINDER_DROP_BEFORE_MS = 60 * 60 * 1000;

export function reminderMillis(
  value: string | undefined,
  fallback: number,
): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  const year = 366 * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > year) {
    throw new Error(
      'Reminder timing must be a non-negative number of milliseconds',
    );
  }
  return Math.floor(parsed);
}

export function reminderLeadMs(env: NodeJS.ProcessEnv = process.env): number {
  return reminderMillis(env.REMINDER_LEAD_MS, DEFAULT_REMINDER_LEAD_MS);
}

export function reminderDropBeforeMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return reminderMillis(
    env.REMINDER_DROP_BEFORE_MS,
    DEFAULT_REMINDER_DROP_BEFORE_MS,
  );
}

// Unset keeps the real 24-hour lead. A number, including 0, schedules from now.
export function reminderDemoDelayMs(
  env: NodeJS.ProcessEnv = process.env,
): number | undefined {
  const value = env.REMINDER_DEMO_DELAY_MS;
  if (value === undefined || value.trim() === '') {
    return undefined;
  }
  return reminderMillis(value, 0);
}

export function reminderDraft(
  appointment: {
    id: string;
    startsAt: Date;
    preferredChannel?: NotificationChannel;
  },
  leadMs: number,
  timing?: { now: Date; demoDelayMs?: number; correlationId?: string },
): NotificationDraft {
  const demoDelayMs = timing?.demoDelayMs;
  const now = timing?.now ?? new Date();
  const payload: Record<string, unknown> = {
    kind: 'reminder',
    appointmentId: appointment.id,
    startsAt: appointment.startsAt.toISOString(),
  };
  if (demoDelayMs === 0) {
    payload.demoDrop = true;
  }
  return {
    appointmentId: appointment.id,
    channel: appointment.preferredChannel ?? 'email',
    payload,
    correlationId: timing?.correlationId ?? randomUUID(),
    nextAttemptAt:
      demoDelayMs === undefined
        ? new Date(appointment.startsAt.getTime() - leadMs)
        : new Date(now.getTime() + demoDelayMs),
  };
}

export function shouldDropReminder(
  payload: Record<string, unknown>,
  now: Date,
  dropBeforeMs: number,
): boolean {
  if (payload.kind !== 'reminder') {
    return false;
  }
  if (payload.demoDrop === true) {
    return true;
  }
  if (typeof payload.startsAt !== 'string') {
    return false;
  }
  const startsAt = new Date(payload.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return false;
  }
  return startsAt.getTime() - now.getTime() <= dropBeforeMs;
}
