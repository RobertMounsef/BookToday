import { describe, expect, it } from 'vitest';
import {
  DEMO_TIME_ZONE,
  buildSlots,
  demoWorkingHours,
  zonedTimeToUtc,
} from '../src/data/demoClinic';

const windows = demoWorkingHours().filter(
  (row) => row.practitionerId === '30000000-0000-4000-8000-000000000001',
);

describe('buildSlots', () => {
  it('turns a Toronto wall time into the matching UTC instant', () => {
    expect(
      zonedTimeToUtc({ year: 2026, month: 1, day: 15 }, 9 * 60, DEMO_TIME_ZONE),
    ).toEqual(new Date('2026-01-15T14:00:00.000Z'));
    expect(
      zonedTimeToUtc({ year: 2026, month: 7, day: 15 }, 9 * 60, DEMO_TIME_ZONE),
    ).toEqual(new Date('2026-07-15T13:00:00.000Z'));
  });

  it('fills working hours on the service duration and stops at the window end', () => {
    const slots = buildSlots({
      windows,
      durationMinutes: 30,
      from: new Date('2026-01-12T15:00:00.000Z'),
      days: 1,
      timeZone: DEMO_TIME_ZONE,
    });

    expect(slots).toHaveLength(14);
    expect(slots[0]).toEqual({
      startsAt: new Date('2026-01-12T14:00:00.000Z'),
      endsAt: new Date('2026-01-12T14:30:00.000Z'),
    });
    expect(slots[5]).toEqual({
      startsAt: new Date('2026-01-12T16:30:00.000Z'),
      endsAt: new Date('2026-01-12T17:00:00.000Z'),
    });
    expect(slots[6]).toEqual({
      startsAt: new Date('2026-01-12T18:00:00.000Z'),
      endsAt: new Date('2026-01-12T18:30:00.000Z'),
    });
    expect(slots.at(-1)?.endsAt).toEqual(new Date('2026-01-12T22:00:00.000Z'));
  });

  it('uses hour boundaries for a 60 minute service', () => {
    const slots = buildSlots({
      windows,
      durationMinutes: 60,
      from: new Date('2026-01-12T15:00:00.000Z'),
      days: 1,
      timeZone: DEMO_TIME_ZONE,
    });

    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      '2026-01-12T14:00:00.000Z',
      '2026-01-12T15:00:00.000Z',
      '2026-01-12T16:00:00.000Z',
      '2026-01-12T18:00:00.000Z',
      '2026-01-12T19:00:00.000Z',
      '2026-01-12T20:00:00.000Z',
      '2026-01-12T21:00:00.000Z',
    ]);
  });

  it('skips Saturday and Sunday', () => {
    const slots = buildSlots({
      windows,
      durationMinutes: 30,
      from: new Date('2026-01-17T15:00:00.000Z'),
      days: 1,
      timeZone: DEMO_TIME_ZONE,
    });

    expect(slots).toEqual([]);
  });
});
