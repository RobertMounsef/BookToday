import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { applyDeliveryUpdate } from '../src/data/pgNotificationRepository';
import {
  PROVIDER_TIMEOUT_MS,
  httpProvider,
  providerRequest,
} from '../src/domain/httpProvider';
import {
  backoffMs,
  planFailure,
  type DeliveryUpdate,
} from '../src/domain/providerRetry';
import type { ClaimedNotification } from '../src/domain/outbox';
import { runWorker } from '../src/domain/workerLoop';
import { startMockProvider } from '../src/mockProvider';

const notification: ClaimedNotification = {
  id: '80000000-0000-4000-8000-000000000041',
  appointmentId: '70000000-0000-4000-8000-000000000001',
  channel: 'email',
  payload: { kind: 'confirmation' },
  attemptCount: 0,
  correlationId: '80000000-0000-4000-8000-000000000042',
};

describe('provider retries', () => {
  it('fails when the provider call omits the notification idempotency key', () => {
    const request = providerRequest(notification, 'http://provider:4000');
    expect(request.headers['idempotency-key']).toBe(notification.id);
  });

  it('does not send a second time when the same notification is retried', async () => {
    const mock = await startMockProvider({ host: '127.0.0.1', status: 200 });
    const provider = httpProvider(mock.url);
    await provider.send(notification);
    await provider.send(notification);
    expect(mock.sends.count).toBe(1);
    await mock.close();
  });

  it('times out after three seconds and hides the provider address', async () => {
    expect(PROVIDER_TIMEOUT_MS).toBe(3000);
    let signal: AbortSignal | undefined;
    const provider = httpProvider(
      'http://provider:4000',
      async (_url, init) => {
        signal = init?.signal ?? undefined;
        throw new Error('connect failed http://user:secret@provider:4000');
      },
    );
    await expect(provider.send(notification)).rejects.toThrow(
      'Provider request failed',
    );
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('backs off and abandons the notification after six attempts', () => {
    const now = new Date('2026-01-12T15:00:00.000Z');
    expect(backoffMs(1)).toBe(1000);
    expect(backoffMs(2)).toBe(2000);
    expect(backoffMs(3)).toBe(4000);
    const retry = planFailure(notification.id, 0, 'Provider returned 503', now);
    expect(retry.outcome).toBe('retry');
    expect(retry.nextAttemptAt?.toISOString()).toBe('2026-01-12T15:00:01.000Z');
    const abandoned = planFailure(
      notification.id,
      5,
      'postgres://booktoday:booktoday@localhost/booktoday',
      now,
    );
    expect(abandoned.outcome).toBe('failed');
    expect(abandoned.error).toBe('[redacted]');
    expect(abandoned.error).not.toContain('booktoday');
  });

  it('stores the final failure on the notification row', async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const update: DeliveryUpdate = {
      id: notification.id,
      outcome: 'failed',
      error: 'Provider returned 500',
    };
    await applyDeliveryUpdate(
      {
        async query(sql: string, params?: unknown[]) {
          calls.push({ sql, params: params ?? [] });
          return { rows: [] };
        },
      },
      update,
    );
    expect(calls[0]?.sql).toContain('last_error');
    expect(calls[0]?.sql).toContain('LEAST(attempt_count + 1, 6)');
    expect(calls[0]?.params[1]).toBe('Provider returned 500');
    expect(calls[0]?.sql).not.toContain('Provider returned 500');
    const migration = readFileSync(
      path.join(process.cwd(), 'migrations/005_notification_retries.sql'),
      'utf8',
    );
    expect(migration).toContain('last_error');
    expect(migration).toContain('attempt_count <= 6');
  });

  it('keeps a failed delivery pending until the backoff has passed', async () => {
    const finished: DeliveryUpdate[][] = [];
    let polls = 0;
    await runWorker({
      claim: async () => {
        polls += 1;
        return {
          rows: polls === 1 ? [notification] : [],
          finish: async (results) => {
            finished.push(results);
          },
          abort: async () => undefined,
        };
      },
      provider: {
        async send() {
          throw new Error('Provider returned 503');
        },
      },
      sleep: async () => undefined,
      shouldStop: () => polls >= 2,
    });
    expect(finished[0]?.[0]?.outcome).toBe('retry');
    expect(finished[0]?.[0]?.error).toBe('Provider returned 503');
  });
});
