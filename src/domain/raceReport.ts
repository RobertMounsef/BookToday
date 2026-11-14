// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

export class ApiUnreachableError extends Error {
  constructor() {
    super('The API is down. A connection error is not a 409.');
    this.name = 'ApiUnreachableError';
  }
}

export async function statusFrom(send: () => Promise<number>): Promise<number> {
  try {
    return await send();
  } catch (error) {
    if (error instanceof ApiUnreachableError) {
      throw error;
    }
    throw new ApiUnreachableError();
  }
}

export function countStatuses(
  statuses: readonly number[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const status of statuses) {
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return counts;
}

export function formatStatusCounts(counts: Map<number, number>): string {
  return [...counts.keys()]
    .sort((left, right) => left - right)
    .map((status) => `status ${status}: ${counts.get(status)}`)
    .join('\n');
}
