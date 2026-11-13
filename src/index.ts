import 'dotenv/config';
import { createApp } from './app';
import { loadConfig } from './config';
import { runPendingMigrations } from './db/migrate';
import { seedDemoClinicFromUrl } from './db/seed';
import { pingPostgres, waitForPostgres } from './waitForPostgres';

async function main(): Promise<void> {
  const config = loadConfig();
  await waitForPostgres({
    ping: () => pingPostgres(config.databaseUrl),
  });
  await runPendingMigrations(config.databaseUrl);
  await seedDemoClinicFromUrl(config.databaseUrl);

  const app = createApp();
  app.listen(config.port, () => {
    console.log(`BookToday API listening on port ${config.port}`);
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Startup failed';
  console.error(message);
  process.exit(1);
});
