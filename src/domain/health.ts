// Requests travel interface -> domain -> data. Business rules live here, with no Express or SQL imports.

export type ReadinessReport = {
  ready: boolean;
  pendingMigrations: string[];
};

export interface ReadinessStore {
  listAppliedMigrations(): Promise<string[]>;
}

export function pendingMigrationNames(
  expectedFiles: string[],
  appliedNames: string[],
): string[] {
  const applied = new Set(appliedNames);
  return expectedFiles
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .filter((file) => {
      const base = file.slice(0, -4);
      return !applied.has(base) && !applied.has(file);
    });
}

export class HealthService {
  constructor(
    private readonly store: ReadinessStore,
    private readonly expectedMigrationFiles: () => string[],
  ) {}

  isLive(): { status: 'ok' } {
    return { status: 'ok' };
  }

  async checkReady(): Promise<ReadinessReport> {
    try {
      const expected = this.expectedMigrationFiles();
      const applied = await this.store.listAppliedMigrations();
      const pending = pendingMigrationNames(expected, applied);
      return {
        ready: pending.length === 0,
        pendingMigrations: pending,
      };
    } catch {
      return {
        ready: false,
        pendingMigrations: [],
      };
    }
  }
}
