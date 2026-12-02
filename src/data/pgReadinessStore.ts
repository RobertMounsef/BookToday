// Requests travel interface -> domain -> data. SQL stays in this folder.

import { readdirSync } from 'fs';
import path from 'path';
import pg from 'pg';
import type { ReadinessStore } from '../domain/health';

export const LIST_APPLIED_MIGRATIONS_SQL = `SELECT name FROM pgmigrations`;

export function readMigrationFiles(
  dir: string = path.resolve(process.cwd(), 'migrations'),
): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

export class PgReadinessStore implements ReadinessStore {
  constructor(
    private readonly databaseUrl: string,
    private readonly timeoutMs = 2_000,
  ) {}

  async listAppliedMigrations(): Promise<string[]> {
    const client = new pg.Client({
      connectionString: this.databaseUrl,
      connectionTimeoutMillis: this.timeoutMs,
    });
    try {
      await client.connect();
      const result = await client.query<{ name: string }>(
        LIST_APPLIED_MIGRATIONS_SQL,
      );
      return result.rows.map((row) => row.name);
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
