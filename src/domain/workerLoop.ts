import type { ClaimedNotification, NotificationProvider } from './outbox';
import { CircuitBreaker } from './circuitBreaker';
import { planFailure, type DeliveryUpdate } from './providerRetry';
import {
  DEFAULT_REMINDER_DROP_BEFORE_MS,
  shouldDropReminder,
} from './reminders';

export type ClaimBatch = {
  rows: ClaimedNotification[];
  finish(results: DeliveryUpdate[]): Promise<void>;
  abort(): Promise<void>;
};

export async function runWorker(input: {
  claim: () => Promise<ClaimBatch>;
  provider: NotificationProvider;
  sleep: (ms: number) => Promise<void>;
  shouldStop: () => boolean;
  breaker?: CircuitBreaker;
  dropBeforeMs?: number;
}): Promise<void> {
  const breaker = input.breaker ?? new CircuitBreaker();
  const dropBeforeMs = input.dropBeforeMs ?? DEFAULT_REMINDER_DROP_BEFORE_MS;
  while (!input.shouldStop()) {
    if (!breaker.canCall()) {
      await input.sleep(1000);
      continue;
    }
    let batch: ClaimBatch | undefined;
    try {
      batch = await input.claim();
      const now = new Date();
      const results: DeliveryUpdate[] = [];
      for (const row of batch.rows) {
        if (!breaker.canCall()) {
          break;
        }
        if (shouldDropReminder(row.payload, now, dropBeforeMs)) {
          results.push({ id: row.id, outcome: 'dropped' });
          continue;
        }
        try {
          await input.provider.send(row);
          breaker.recordSuccess();
          results.push({ id: row.id, outcome: 'sent' });
        } catch (error) {
          const opened = breaker.recordFailure();
          results.push(
            planFailure(
              row.id,
              row.attemptCount,
              redactWorkerError(error),
              now,
            ),
          );
          if (opened) {
            console.error('Provider circuit opened');
          }
        }
      }
      await batch.finish(results);
      batch = undefined;
      if (!input.shouldStop()) {
        await input.sleep(1000);
      }
    } catch (error) {
      if (batch) {
        await batch.abort();
      }
      console.error(redactWorkerError(error));
      if (!input.shouldStop()) {
        await input.sleep(1000);
      }
    }
  }
}

export function redactWorkerError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Worker failed';
  return message.replace(/postgres:\/\/\S+/gi, '[redacted]');
}
