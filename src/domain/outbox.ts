import { randomUUID } from 'node:crypto';

export type NotificationChannel = 'email' | 'sms';

export type NotificationDraft = {
  appointmentId: string;
  channel: NotificationChannel;
  payload: Record<string, unknown>;
  correlationId: string;
  nextAttemptAt?: Date;
};

export type ClaimedNotification = {
  id: string;
  appointmentId: string;
  channel: NotificationChannel;
  payload: Record<string, unknown>;
  attemptCount: number;
  correlationId: string;
};

export interface NotificationProvider {
  send(notification: ClaimedNotification): Promise<void>;
}

const SECRET_KEYS = new Set([
  'password',
  'accessToken',
  'token',
  'authorization',
  'jwt',
]);

export function confirmationDraft(
  appointment: {
    id: string;
    startsAt: Date;
    preferredChannel?: NotificationChannel;
  },
  correlationId: string = randomUUID(),
): NotificationDraft {
  return {
    appointmentId: appointment.id,
    channel: appointment.preferredChannel ?? 'email',
    payload: {
      kind: 'confirmation',
      appointmentId: appointment.id,
      startsAt: appointment.startsAt.toISOString(),
    },
    correlationId,
  };
}

export function cancellationDraft(
  appointment: {
    id: string;
    preferredChannel?: NotificationChannel;
  },
  correlationId: string = randomUUID(),
): NotificationDraft {
  return {
    appointmentId: appointment.id,
    channel: appointment.preferredChannel ?? 'email',
    payload: {
      kind: 'cancellation',
      appointmentId: appointment.id,
    },
    correlationId,
  };
}

export function notificationParameters(draft: NotificationDraft): {
  appointmentId: string;
  channel: NotificationChannel;
  payload: string;
  correlationId: string;
  nextAttemptAt: Date | null;
} {
  if (!isUuid(draft.appointmentId) || !isUuid(draft.correlationId)) {
    throw new Error('Notification ids must be uuids');
  }
  if (
    draft.nextAttemptAt !== undefined &&
    Number.isNaN(draft.nextAttemptAt.getTime())
  ) {
    throw new Error('Reminder time is invalid');
  }
  if (draft.channel !== 'email' && draft.channel !== 'sms') {
    throw new Error('Notification channel must be email or sms');
  }
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(draft.payload)) {
    if (!SECRET_KEYS.has(key)) {
      payload[key] = value;
    }
  }
  const encoded = JSON.stringify(payload);
  if (encoded.length > 4000) {
    throw new Error('Notification payload is too large');
  }
  return {
    appointmentId: draft.appointmentId,
    channel: draft.channel,
    payload: encoded,
    correlationId: draft.correlationId,
    nextAttemptAt: draft.nextAttemptAt ?? null,
  };
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}
