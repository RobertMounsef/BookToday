import 'dotenv/config';
import { PgNotificationRepository } from './data/pgNotificationRepository';
import { httpProvider } from './domain/httpProvider';
import type { NotificationProvider } from './domain/outbox';
import { redactWorkerError, runWorker } from './domain/workerLoop';
import { reminderDropBeforeMs } from './domain/reminders';

function databaseUrl(): string {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('postgres')) {
    throw new Error('DATABASE_URL must be a postgres URL');
  }
  return url;
}

export function acceptingProvider(): NotificationProvider {
  return {
    async send() {
      return undefined;
    },
  };
}

export function providerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): NotificationProvider {
  const url = env.PROVIDER_URL ?? '';
  if (url.trim().length === 0) {
    return acceptingProvider();
  }
  return httpProvider(url);
}

async function main(): Promise<void> {
  const repository = new PgNotificationRepository(databaseUrl());
  let stopped = false;
  process.on('SIGTERM', () => {
    stopped = true;
  });
  process.on('SIGINT', () => {
    stopped = true;
  });
  console.log('BookToday worker listening for notifications');
  await runWorker({
    claim: () => repository.claim(),
    provider: providerFromEnv(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    shouldStop: () => stopped,
    dropBeforeMs: reminderDropBeforeMs(),
  });
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(redactWorkerError(error));
    process.exit(1);
  });
}
