import { describe, expect, it } from 'vitest';
import { seedDemoClinic, type SeedDb } from '../src/data/seed';

describe('seedDemoClinic', () => {
  it('inserts the demo rows with conflict skips so a second run does not duplicate them', async () => {
    const calls: { sql: string; params: readonly unknown[] }[] = [];
    const db: SeedDb = {
      query: async (sql, params = []) => {
        calls.push({ sql, params });
      },
    };

    const result = await seedDemoClinic(
      db,
      new Date('2026-01-12T15:00:00.000Z'),
      async () => 'stored-hash',
    );

    expect(result.slots).toBe(350);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.sql.includes('ON CONFLICT'))).toBe(true);
    expect(calls.some((call) => call.params.includes('demo-staff'))).toBe(
      false,
    );
    expect(calls.some((call) => call.params.includes('demo-patient'))).toBe(
      false,
    );
    expect(calls.some((call) => call.params.includes('stored-hash'))).toBe(
      true,
    );

    const firstSlots = calls.find((call) =>
      call.sql.includes('INSERT INTO time_slots'),
    );
    expect(firstSlots?.params[1]).toEqual(new Date('2026-01-12T14:00:00.000Z'));
  });
});
