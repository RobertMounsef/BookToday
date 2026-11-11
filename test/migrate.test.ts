import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  runPendingMigrations,
  type MigrationRunner,
} from '../src/data/migrate';

const databaseUrl = 'postgres://booktoday:secret@localhost:5432/booktoday';

describe('runPendingMigrations', () => {
  it('runs pending migrations up against the configured database', async () => {
    const calls: Parameters<MigrationRunner>[0][] = [];

    await runPendingMigrations(databaseUrl, async (options) => {
      calls.push(options);
    });

    expect(calls).toEqual([
      {
        databaseUrl,
        dir: path.resolve(process.cwd(), 'migrations'),
        direction: 'up',
        migrationsTable: 'pgmigrations',
      },
    ]);
  });

  it('rejects when a migration fails and hides the database url', async () => {
    await expect(
      runPendingMigrations(databaseUrl, async () => {
        throw new Error(`migration failed for ${databaseUrl}`);
      }),
    ).rejects.toThrow('migration failed for [redacted]');
  });
});
