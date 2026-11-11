import pg from 'pg';

type WaitOptions = {
  ping: () => Promise<void>;
  timeoutMs?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

// The API must not accept traffic until Postgres accepts a connection.
// Startup will later apply migrations, and a refused connection would crash that boot.
export async function waitForPostgres(options: WaitOptions): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 500;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const deadline = now() + timeoutMs;

  for (;;) {
    try {
      await options.ping();
      return;
    } catch {
      if (now() >= deadline) {
        // The driver error can include the connection string, which holds the password.
        throw new Error(
          'Postgres did not accept connections before startup timed out',
        );
      }
      await sleep(intervalMs);
    }
  }
}

export async function pingPostgres(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } finally {
    await client.end().catch(() => undefined);
  }
}
