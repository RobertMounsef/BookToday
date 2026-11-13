import { describe, expect, it } from 'vitest';
import { waitForPostgres } from '../src/data/waitForPostgres';

describe('waitForPostgres', () => {
  it('keeps retrying until a connection is accepted', async () => {
    const attempts: number[] = [];
    let open = false;

    await waitForPostgres({
      ping: async () => {
        attempts.push(attempts.length + 1);
        if (!open) {
          throw new Error('connection refused');
        }
      },
      timeoutMs: 1_000,
      intervalMs: 10,
      now: () => 0,
      sleep: async () => {
        open = true;
      },
    });

    expect(attempts).toEqual([1, 2]);
  });

  it('fails without reporting the database url when the wait times out', async () => {
    let clock = 0;

    await expect(
      waitForPostgres({
        ping: async () => {
          throw new Error(
            'connect ECONNREFUSED postgres://booktoday:booktoday@db:5432/booktoday',
          );
        },
        timeoutMs: 100,
        intervalMs: 50,
        now: () => clock,
        sleep: async () => {
          clock += 50;
        },
      }),
    ).rejects.toThrow(
      'Postgres did not accept connections before startup timed out',
    );
  });
});
