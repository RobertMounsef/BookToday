import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  LIST_APPLIED_MIGRATIONS_SQL,
  readMigrationFiles,
} from '../src/data/pgReadinessStore';
import { HealthService, pendingMigrationNames } from '../src/domain/health';
import { createApp } from '../src/interface/app';

describe('health endpoints', () => {
  it('returns 200 from /healthz without a bearer token', async () => {
    const app = createApp();
    const response = await request(app).get('/healthz');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('returns 200 from /readyz without a bearer token when Postgres is reachable and migrations are applied', async () => {
    const files = readMigrationFiles();
    const applied = files.map((file) => file.replace(/\.sql$/, ''));
    const app = createApp({
      health: new HealthService(
        { listAppliedMigrations: async () => applied },
        () => files,
      ),
    });

    const response = await request(app).get('/readyz');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready' });
  });

  it('returns 503 problem+json from /readyz when a migration is missing', async () => {
    const app = createApp({
      health: new HealthService(
        { listAppliedMigrations: async () => ['001_core_tables'] },
        () => ['001_core_tables.sql', '002_versions_exclusion_idempotency.sql'],
      ),
    });

    const response = await request(app).get('/readyz');
    expect(response.status).toBe(503);
    expect(response.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(response.body).toMatchObject({
      status: 503,
      title: 'Service Unavailable',
      code: 'service_unavailable',
      detail: 'Service is not ready.',
    });
  });

  it('returns 503 without leaking database details when Postgres is unreachable', async () => {
    const app = createApp({
      health: new HealthService(
        {
          listAppliedMigrations: async () => {
            throw new Error(
              'connect ECONNREFUSED postgres://secret:pass@db:5432/booktoday',
            );
          },
        },
        () => ['001_core_tables.sql'],
      ),
    });

    const response = await request(app).get('/readyz');
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('service_unavailable');
    expect(JSON.stringify(response.body)).not.toContain('ECONNREFUSED');
    expect(JSON.stringify(response.body)).not.toContain('postgres://');
  });

  it('computes pending migration names and documents the probes in README.md', () => {
    expect(
      pendingMigrationNames(
        ['001_core_tables.sql', '002_next.sql', 'README.txt'],
        ['001_core_tables'],
      ),
    ).toEqual(['002_next.sql']);
    expect(LIST_APPLIED_MIGRATIONS_SQL).toContain('pgmigrations');

    const readme = readFileSync(
      path.resolve(process.cwd(), 'README.md'),
      'utf8',
    );
    expect(readme).toContain('/healthz');
    expect(readme).toContain('/readyz');
  });
});
