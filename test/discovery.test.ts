import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { isBookable, type BookableSlot } from '../src/domain/bookable';
import {
  DiscoveryService,
  type AvailabilityQuery,
  type DiscoveryRepository,
  type PractitionerSummary,
} from '../src/domain/discovery';
import { createApp } from '../src/interface/app';

const now = new Date('2026-11-16T15:00:00.000Z');

function slot(
  state: BookableSlot['state'],
  holdExpiresAt: string | null,
): BookableSlot {
  return {
    startsAt: new Date('2026-11-16T14:00:00.000Z'),
    endsAt: new Date('2026-11-16T14:30:00.000Z'),
    state,
    holdExpiresAt: holdExpiresAt ? new Date(holdExpiresAt) : null,
  };
}

describe('isBookable', () => {
  it('keeps an open slot and an expired hold, and drops a live hold and a booking', () => {
    expect(isBookable(slot('open', null), now)).toBe(true);
    expect(isBookable(slot('held', '2026-11-16T15:00:00.000Z'), now)).toBe(
      true,
    );
    expect(isBookable(slot('held', '2026-11-16T14:59:00.000Z'), now)).toBe(
      true,
    );
    expect(isBookable(slot('held', '2026-11-16T15:00:01.000Z'), now)).toBe(
      false,
    );
    expect(isBookable(slot('booked', null), now)).toBe(false);
  });
});

describe('DiscoveryService', () => {
  it('returns only bookable slots and does not write', async () => {
    const writes: string[] = [];
    const stored = [
      slot('open', null),
      slot('held', '2026-11-16T15:30:00.000Z'),
      slot('held', '2026-11-16T14:00:00.000Z'),
      slot('booked', null),
    ];
    stored[1].startsAt = new Date('2026-11-16T14:30:00.000Z');
    stored[2].startsAt = new Date('2026-11-16T15:00:00.000Z');
    stored[3].startsAt = new Date('2026-11-16T15:30:00.000Z');
    const repo: DiscoveryRepository = {
      async listPractitioners(): Promise<PractitionerSummary[]> {
        return [{ id: 'p1', name: 'Nora Chen', clinicId: 'c1' }];
      },
      async listSlots(query: AvailabilityQuery) {
        writes.push(query.practitionerId);
        return stored;
      },
    };

    const slots = await new DiscoveryService(repo, () => now).listAvailability({
      practitionerId: 'p1',
      serviceId: 's1',
      from: new Date('2026-11-16T14:00:00.000Z'),
      to: new Date('2026-11-16T18:00:00.000Z'),
    });

    expect(slots.map((item) => item.state)).toEqual(['open', 'held']);
    expect(slots[1]?.holdExpiresAt?.toISOString()).toBe(
      '2026-11-16T14:00:00.000Z',
    );
    expect(writes).toEqual(['p1']);
  });
});

describe('public discovery routes', () => {
  const discovery = new DiscoveryService({
    async listPractitioners() {
      return [
        {
          id: '30000000-0000-4000-8000-000000000001',
          name: 'Nora Chen',
          clinicId: '10000000-0000-4000-8000-000000000001',
        },
      ];
    },
    async listSlots() {
      return [slot('open', null)];
    },
  });

  it('lists practitioners without a token', async () => {
    const response = await request(createApp({ discovery }))
      .get('/v1/practitioners')
      .query({
        clinicId: '10000000-0000-4000-8000-000000000001',
        serviceId: '20000000-0000-4000-8000-000000000001',
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      practitioners: [
        {
          id: '30000000-0000-4000-8000-000000000001',
          name: 'Nora Chen',
          clinicId: '10000000-0000-4000-8000-000000000001',
        },
      ],
    });
  });

  it('lists bookable times without a token', async () => {
    const response = await request(createApp({ discovery }))
      .get('/v1/availability')
      .query({
        practitionerId: '30000000-0000-4000-8000-000000000001',
        serviceId: '20000000-0000-4000-8000-000000000001',
        from: '2026-11-16T14:00:00.000Z',
        to: '2026-11-16T18:00:00.000Z',
      });

    expect(response.status).toBe(200);
    expect(response.body.slots).toEqual([
      {
        startsAt: '2026-11-16T14:00:00.000Z',
        endsAt: '2026-11-16T14:30:00.000Z',
      },
    ]);
  });
});
