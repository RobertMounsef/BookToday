import { randomUUID } from 'node:crypto';
import type { NotificationDraft } from './outbox';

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

export function reminderDraft(
  appointment: { id: string; startsAt: Date },
  leadMs: number,
): NotificationDraft {
  return {
    appointmentId: appointment.id,
    channel: 'email',
    payload: {
      kind: 'reminder',
      appointmentId: appointment.id,
      startsAt: appointment.startsAt.toISOString(),
    },
    correlationId: randomUUID(),
    nextAttemptAt: new Date(appointment.startsAt.getTime() - leadMs),
  };
}

export function shouldDropReminder(
  payload: Record<string, unknown>,
  now: Date,
  dropBeforeMs: number,
): boolean {
  if (payload.kind !== 'reminder' || typeof payload.startsAt !== 'string') {
    return false;
  }
  const startsAt = new Date(payload.startsAt);
  if (Number.isNaN(startsAt.getTime())) {
    return false;
  }
  return startsAt.getTime() - now.getTime() <= dropBeforeMs;
}
