import { describe, expect, it } from 'vitest';
import {
  ApiUnreachableError,
  countStatuses,
  formatStatusCounts,
  statusFrom,
} from '../src/domain/raceReport';

describe('race report', () => {
  it('does not turn a connection error into a 409', async () => {
    await expect(
      statusFrom(async () => {
        throw new Error('connect ECONNREFUSED');
      }),
    ).rejects.toBeInstanceOf(ApiUnreachableError);
  });

  it('counts the statuses it was given', () => {
    const counts = countStatuses([201, 409, 409]);
    expect(formatStatusCounts(counts)).toBe('status 201: 1\nstatus 409: 2');
  });
});
