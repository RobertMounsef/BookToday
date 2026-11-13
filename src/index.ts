import 'dotenv/config';
import { loadConfig } from './config';
import { PgDiscoveryRepository } from './data/pgDiscoveryRepository';
import { PgNaiveHoldRepository } from './data/pgNaiveHoldRepository';
import { runPendingMigrations } from './data/migrate';
import { seedDemoClinicFromUrl } from './data/seed';
import { PgUserRepository } from './data/pgUserRepository';
import { pingPostgres, waitForPostgres } from './data/waitForPostgres';
import { AuthService } from './domain/auth';
import { DiscoveryService } from './domain/discovery';
import { HoldsService } from './domain/holds';
import { Hs256Tokens } from './domain/tokens';
import { createApp } from './interface/app';

async function main(): Promise<void> {
  const config = loadConfig();
  await waitForPostgres({
    ping: () => pingPostgres(config.databaseUrl),
  });
  await runPendingMigrations(config.databaseUrl);
  await seedDemoClinicFromUrl(config.databaseUrl);

  const tokens = new Hs256Tokens(config.jwtSecret);
  const app = createApp({
    discovery: new DiscoveryService(
      new PgDiscoveryRepository(config.databaseUrl),
    ),
    holds: new HoldsService(
      new PgNaiveHoldRepository(config.databaseUrl),
      config.holdsLocking,
    ),
    auth: new AuthService(new PgUserRepository(config.databaseUrl), tokens),
    tokens,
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
