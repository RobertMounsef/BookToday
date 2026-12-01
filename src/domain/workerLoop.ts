import type { ClaimedNotification, NotificationProvider } from './outbox';

export async function deliverAll(
  rows: ClaimedNotification[],
  provider: NotificationProvider,
): Promise<void> {
  for (const row of rows) {
    await provider.send(row);
  }
}

export type ClaimBatch = {
  rows: ClaimedNotification[];
  finish(): Promise<void>;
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
      await deliverAll(batch.rows, input.provider);
      await batch.finish();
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
