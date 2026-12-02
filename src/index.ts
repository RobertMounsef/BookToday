import 'dotenv/config';
import { loadConfig } from './config';
import { PgAppointmentRepository } from './data/pgAppointmentRepository';
import { PgDiscoveryRepository } from './data/pgDiscoveryRepository';
import { PgNaiveHoldRepository } from './data/pgNaiveHoldRepository';
import { PgNotificationRepository } from './data/pgNotificationRepository';
import { PgReadinessStore, readMigrationFiles } from './data/pgReadinessStore';
import { runPendingMigrations } from './data/migrate';
import { seedDemoClinicFromUrl } from './data/seed';
import { PgUserRepository } from './data/pgUserRepository';
import { pingPostgres, waitForPostgres } from './data/waitForPostgres';
import {
  AppointmentsService,
  recordCancellationNotice,
  recordConfirmationNotification,
} from './domain/appointments';
import { FailedNotificationsService } from './domain/failedNotifications';
import { HealthService } from './domain/health';
import { reminderDemoDelayMs, reminderLeadMs } from './domain/reminders';
import { AuthService } from './domain/auth';
import { DiscoveryService } from './domain/discovery';
import { HoldsService } from './domain/holds';
import { defaultLogger } from './domain/logger';
import { RateLimiter } from './domain/rateLimit';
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
  const bookings = new PgNaiveHoldRepository(config.databaseUrl);
  const app = createApp({
    discovery: new DiscoveryService(
      new PgDiscoveryRepository(config.databaseUrl),
    ),
    holds: new HoldsService(bookings, config.holdsLocking),
    appointments: new AppointmentsService(
      bookings,
      () => new Date(),
      recordConfirmationNotification,
      new PgAppointmentRepository(config.databaseUrl),
      recordCancellationNotice,
      reminderLeadMs(),
      reminderDemoDelayMs(),
      bookings,
    ),
    failedNotifications: new FailedNotificationsService(
      new PgNotificationRepository(config.databaseUrl),
    ),
    auth: new AuthService(new PgUserRepository(config.databaseUrl), tokens),
    tokens,
    health: new HealthService(
      new PgReadinessStore(config.databaseUrl),
      readMigrationFiles,
    ),
    holdRateLimit: new RateLimiter({ limit: config.holdRateLimitPerMin }),
    discoveryRateLimit: new RateLimiter({
      limit: config.discoveryRateLimitPerMin,
    }),
  });
  app.listen(config.port, () => {
    defaultLogger.info('api_started', {
      port: config.port,
      message: `BookToday API listening on port ${config.port}`,
    });
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Startup failed';
  defaultLogger.error('api_startup_failed', { detail: message });
  process.exit(1);
});
