import type { ClaimedNotification, NotificationProvider } from './outbox';
import { planFailure, type DeliveryUpdate } from './providerRetry';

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
}): Promise<void> {
  while (!input.shouldStop()) {
    let batch: ClaimBatch | undefined;
    try {
      batch = await input.claim();
      const now = new Date();
      const results: DeliveryUpdate[] = [];
      for (const row of batch.rows) {
        try {
          await input.provider.send(row);
          results.push({ id: row.id, outcome: 'sent' });
        } catch (error) {
          results.push(
            planFailure(
              row.id,
              row.attemptCount,
              redactWorkerError(error),
              now,
            ),
          );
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
