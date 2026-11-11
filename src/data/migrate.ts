// Requests travel interface -> domain -> data. SQL stays in this folder.

import path from 'path';

type PendingMigrationOptions = {
  databaseUrl: string;
  dir: string;
  direction: 'up';
  migrationsTable: 'pgmigrations';
};

export type MigrationRunner = (
  options: PendingMigrationOptions,
) => Promise<unknown>;

// node-pg-migrate is ESM. This project compiles to CommonJS, which cannot
// require() an ESM package, so the default runner loads it with import().
// The specifier is a variable because tsconfig moduleResolution "Node" does
// not read the package exports map, and a string literal import fails tsc.
async function defaultRunner(
  options: PendingMigrationOptions,
): Promise<unknown> {
  const specifier = 'node-pg-migrate';
  const nodePgMigrate = (await import(specifier)) as {
    runner: MigrationRunner;
  };
  return nodePgMigrate.runner(options);
}

function failureMessage(error: unknown, databaseUrl: string): string {
  const message =
    error instanceof Error
      ? error.message
      : 'Applying database migrations failed';
  return message.split(databaseUrl).join('[redacted]');
}

// Applies files in migrations/ that are not yet listed in pgmigrations.
// A second call finds every file already recorded and leaves the schema alone.
export async function runPendingMigrations(
  databaseUrl: string,
  run: MigrationRunner = defaultRunner,
): Promise<void> {
  try {
    await run({
      databaseUrl,
      dir: path.resolve(process.cwd(), 'migrations'),
      direction: 'up',
      migrationsTable: 'pgmigrations',
    });
  } catch (error) {
    throw new Error(failureMessage(error, databaseUrl), { cause: error });
  }
}
