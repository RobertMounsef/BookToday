import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const migrationsDir = path.join(process.cwd(), 'migrations');
const sql = readFileSync(
  path.join(migrationsDir, '004_notifications.sql'),
  'utf8',
);

describe('notifications migration', () => {
  it('creates the outbox table after the appointment service migration', () => {
    const files = readdirSync(migrationsDir).sort();
    expect(files).toContain('003_appointment_service.sql');
    expect(files).toContain('004_notifications.sql');
    expect(files.indexOf('004_notifications.sql')).toBeGreaterThan(
      files.indexOf('003_appointment_service.sql'),
    );
  });

  it('stores channel, payload, status, attempts, and a correlation id', () => {
    expect(sql).toContain('CREATE TABLE notifications');
    expect(sql).toContain('appointment_id uuid NOT NULL');
    expect(sql).toContain("channel IN ('email', 'sms')");
    expect(sql).toContain('payload jsonb NOT NULL');
    expect(sql).toContain('status text NOT NULL');
    expect(sql).toContain('attempt_count integer NOT NULL');
    expect(sql).toContain('correlation_id text NOT NULL');
  });

  it('indexes pending rows for a locked claim of 20', () => {
    expect(sql).toContain('FOR UPDATE SKIP LOCKED LIMIT 20');
    expect(sql).toContain("WHERE status = 'pending'");
  });
});
