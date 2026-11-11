import 'dotenv/config';
import { loadConfig } from './config';
import { PgSlotRepository } from './data/pgSlotRepository';
import { runPendingMigrations } from './data/migrate';
import { seedDemoClinicFromUrl } from './data/seed';
import { pingPostgres, waitForPostgres } from './data/waitForPostgres';
import { HoldsService } from './domain/holds';
import { createApp } from './interface/app';

async function main(): Promise<void> {
  const config = loadConfig();
  await waitForPostgres({
    ping: () => pingPostgres(config.databaseUrl),
  });
  await runPendingMigrations(config.databaseUrl);
  await seedDemoClinicFromUrl(config.databaseUrl);

  const app = createApp({
    holds: new HoldsService(new PgSlotRepository(config.databaseUrl)),
  });
  app.listen(config.port, () => {
    console.log(`BookToday API listening on port ${config.port}`);
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Startup failed';
  console.error(message);
  process.exit(1);
});
