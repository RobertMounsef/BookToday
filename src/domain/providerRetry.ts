export const MAX_PROVIDER_ATTEMPTS = 6;

export type DeliveryUpdate = {
  id: string;
  outcome: 'sent' | 'retry' | 'failed' | 'dropped';
  nextAttemptAt?: Date;
  error?: string;
};

export function backoffMs(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), 60_000);
}

export function safeProviderError(error: string): string {
  return error
    .replace(/postgres:\/\/\S+/gi, '[redacted]')
    .replace(/[\r\n]/g, ' ')
    .split(String.fromCharCode(0))
    .join('')
    .slice(0, 500);
}

export function planFailure(
  id: string,
  attemptCount: number,
  error: string,
  now: Date,
): DeliveryUpdate {
  const next = attemptCount + 1;
  const message = safeProviderError(error);
  if (next >= MAX_PROVIDER_ATTEMPTS) {
    return { id, outcome: 'failed', error: message };
  }
  return {
    id,
    outcome: 'retry',
    nextAttemptAt: new Date(now.getTime() + backoffMs(next)),
    error: message,
  };
}
