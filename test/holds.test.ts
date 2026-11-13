import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { HoldsService } from '../src/domain/holds';
import {
  HOLD_TTL_MS,
  isHoldable,
  type HoldSlot,
  type NaiveHoldRepository,
} from '../src/domain/naiveHolds';
import type { HoldLockResult } from '../src/domain/protectedHolds';
import type { Schedule } from '../src/domain/scheduleRules';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const now = new Date('2026-01-12T15:00:00.000Z');
const startsAt = new Date('2026-01-12T14:00:00.000Z');
const actor = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
};

const schedule: Schedule = {
  offersService: true,
  timeZone: 'America/Toronto',
  durationMinutes: 30,
  windows: [
    { dayOfWeek: 1, startMinutes: 9 * 60, endMinutes: 12 * 60 },
    { dayOfWeek: 1, startMinutes: 13 * 60, endMinutes: 17 * 60 },
  ],
};

class MemoryHolds implements NaiveHoldRepository {
  async holdWithLock(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
    now: Date;
  }): Promise<HoldLockResult> {
    const slot = await this.findSlot();
    if (!slot || !isHoldable(slot, input.now)) {
      return 'unavailable';
    }
    await this.writeHold(input);
    return 'held';
  }

  slot: HoldSlot | null = {
    id: '60000000-0000-4000-8000-000000000001',
    practitionerId: '30000000-0000-4000-8000-000000000001',
    startsAt,
    endsAt: new Date('2026-01-12T14:30:00.000Z'),
    state: 'open',
    serviceId: null,
    heldByUserId: null,
    holdExpiresAt: null,
  };
  offers = true;
  writes = 0;

  async loadSchedule(): Promise<Schedule> {
    return {
      ...schedule,
      offersService: this.offers,
      windows: schedule.windows,
    };
  }

  async findSlot(): Promise<HoldSlot | null> {
    if (!this.slot) {
      return null;
    }
    return { ...this.slot };
  }

  async writeHold(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
  }): Promise<void> {
    this.writes += 1;
    if (!this.slot) {
      throw new Error('missing slot');
    }
    this.slot.state = 'held';
    this.slot.serviceId = input.serviceId;
    this.slot.heldByUserId = input.userId;
    this.slot.holdExpiresAt = input.holdExpiresAt;
  }
}

const requestBody = {
  practitionerId: '30000000-0000-4000-8000-000000000001',
  serviceId: '20000000-0000-4000-8000-000000000001',
  startsAt,
};

describe('naive holds', () => {
  it('holds an open slot and rejects a second sequential hold', async () => {
    const repo = new MemoryHolds();
    const holds = new HoldsService(
      repo,
      'naive',
      () => now,
      async () => {},
    );

    const first = await holds.createHold(actor, requestBody);
    expect(first.holdExpiresAt.getTime() - now.getTime()).toBe(HOLD_TTL_MS);
    expect(first.state).toBe('held');

    await expect(holds.createHold(actor, requestBody)).rejects.toMatchObject({
      code: 'slot_unavailable',
    });
    expect(repo.writes).toBe(1);
  });

  it('lets two overlapping naive holds both succeed', async () => {
    const repo = new MemoryHolds();
    let entered = 0;
    let release: () => void = () => {};
    const bothArrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holds = new HoldsService(
      repo,
      'naive',
      () => now,
      async () => {
        entered += 1;
        if (entered === 2) {
          release();
        }
        await bothArrived;
      },
    );

    const results = await Promise.all([
      holds.createHold(actor, requestBody),
      holds.createHold(actor, requestBody),
    ]);

    expect(results).toHaveLength(2);
    expect(repo.writes).toBe(2);
  });

  it('returns the schedule rule codes from the domain', async () => {
    const repo = new MemoryHolds();
    const holds = new HoldsService(
      repo,
      'naive',
      () => now,
      async () => {},
    );
    repo.offers = false;

    await expect(holds.createHold(actor, requestBody)).rejects.toMatchObject({
      code: 'service_not_offered_by_practitioner',
    });

    repo.offers = true;
    await expect(
      holds.createHold(actor, {
        ...requestBody,
        startsAt: new Date('2026-01-12T13:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'outside_working_hours' });

    await expect(
      holds.createHold(actor, {
        ...requestBody,
        startsAt: new Date('2026-01-12T14:15:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'start_not_on_boundary' });
  });

  it('places a hold over HTTP and keeps a second caller out', async () => {
    const tokens = new Hs256Tokens('local-only-demo-jwt-secret-value');
    const bearer = tokens.sign(actor);
    const app = createApp({
      tokens,
      holds: new HoldsService(
        new MemoryHolds(),
        'naive',
        () => now,
        async () => {},
      ),
    });

    const first = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Idempotency-Key', 'hold-a')
      .send({
        ...requestBody,
        startsAt: startsAt.toISOString(),
      });
    const second = await request(app)
      .post('/v1/holds')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Idempotency-Key', 'hold-b')
      .send({
        ...requestBody,
        startsAt: startsAt.toISOString(),
      });

    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      id: '60000000-0000-4000-8000-000000000001',
      state: 'held',
      holdExpiresAt: new Date(now.getTime() + HOLD_TTL_MS).toISOString(),
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('slot_unavailable');
  });
});

class RacingLock extends MemoryHolds {
  private tail: Promise<void> = Promise.resolve();

  override async holdWithLock(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
    now: Date;
  }): Promise<HoldLockResult> {
    const previous = this.tail;
    let release: () => void = () => {};
    this.tail = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await super.holdWithLock(input);
    } finally {
      release();
    }
  }
}

describe('protected holds', () => {
  it('keeps a single hold where the unlocked write accepts two', async () => {
    const locked = new RacingLock();
    const holds = new HoldsService(locked, 'protected', () => now);
    const settled = await Promise.allSettled([
      holds.createHold(actor, requestBody),
      holds.createHold(actor, requestBody),
    ]);

    expect(settled.filter((item) => item.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(locked.writes).toBe(1);
  });

  it('takes an expired hold and maps an exclusion failure to slot_unavailable', async () => {
    const repo = new MemoryHolds();
    if (!repo.slot) {
      throw new Error('missing slot');
    }
    repo.slot.state = 'held';
    repo.slot.serviceId = requestBody.serviceId;
    repo.slot.heldByUserId = '40000000-0000-4000-8000-000000000003';
    repo.slot.holdExpiresAt = new Date(now.getTime() - 1000);
    const holds = new HoldsService(repo, 'protected', () => now);

    const renewed = await holds.createHold(actor, requestBody);
    expect(renewed.holdExpiresAt.toISOString()).toBe(
      new Date(now.getTime() + HOLD_TTL_MS).toISOString(),
    );

    const blocked = new MemoryHolds();
    blocked.holdWithLock = async () => {
      throw Object.assign(new Error('exclusion'), { code: '23P01' });
    };
    await expect(
      new HoldsService(blocked, 'protected', () => now).createHold(
        actor,
        requestBody,
      ),
    ).rejects.toMatchObject({ code: 'slot_unavailable' });
  });
});
