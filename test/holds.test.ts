import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { HoldsService } from '../src/domain/holds';
import {
  HOLD_TTL_MS,
  isHoldable,
  type HoldSlot,
  type NaiveHoldRepository,
} from '../src/domain/naiveHolds';
import type {
  HoldLockResult,
  IdempotencyClaim,
} from '../src/domain/protectedHolds';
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
    idempotency?: IdempotencyClaim;
  }): Promise<HoldLockResult> {
    if (input.idempotency) {
      const saved = this.saved.get(this.identity(input.idempotency));
      if (saved) {
        if (saved.hash !== input.idempotency.requestHash) {
          return { kind: 'reuse' };
        }
        return { kind: 'replay', body: saved.body };
      }
    }
    const slot = this.storedSlot(input.slotId);
    if (!slot || !isHoldable(slot, input.now)) {
      return { kind: 'unavailable' };
    }
    await this.writeHold(input);
    if (input.idempotency) {
      this.saved.set(this.identity(input.idempotency), {
        hash: input.idempotency.requestHash,
        body: {
          id: slot.id,
          practitionerId: slot.practitionerId,
          serviceId: input.serviceId,
          startsAt: slot.startsAt.toISOString(),
          endsAt: slot.endsAt.toISOString(),
          holdExpiresAt: input.holdExpiresAt.toISOString(),
          state: 'held',
        },
      });
    }
    return { kind: 'held' };
  }

  storedSlot(id: string): HoldSlot | null {
    if (this.slot?.id === id) {
      return this.slot;
    }
    if (this.extra?.id === id) {
      return this.extra;
    }
    return null;
  }

  identity(claim: IdempotencyClaim): string {
    return `${claim.endpoint}:${claim.subject}:${claim.key}`;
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
  extra: HoldSlot | null = null;
  saved = new Map<string, { hash: string; body: unknown }>();

  async loadSchedule(): Promise<Schedule> {
    return {
      ...schedule,
      offersService: this.offers,
      windows: schedule.windows,
    };
  }

  async findSlot(
    _practitionerId: string,
    startsAt: Date,
  ): Promise<HoldSlot | null> {
    const match = [this.slot, this.extra].find(
      (slot) => slot?.startsAt.getTime() === startsAt.getTime(),
    );
    return match ? { ...match } : null;
  }

  async writeHold(input: {
    slotId: string;
    serviceId: string;
    userId: string;
    holdExpiresAt: Date;
  }): Promise<void> {
    this.writes += 1;
    const slot = this.storedSlot(input.slotId);
    if (!slot) {
      throw new Error('missing slot');
    }
    slot.state = 'held';
    slot.serviceId = input.serviceId;
    slot.heldByUserId = input.userId;
    slot.holdExpiresAt = input.holdExpiresAt;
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
    expect(first.hold.holdExpiresAt.getTime() - now.getTime()).toBe(
      HOLD_TTL_MS,
    );
    expect(first.hold.state).toBe('held');
    expect(first.replayed).toBe(false);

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
    idempotency?: IdempotencyClaim;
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
    expect(renewed.hold.holdExpiresAt.toISOString()).toBe(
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

describe('hold idempotency', () => {
  const other = {
    ...actor,
    id: '40000000-0000-4000-8000-000000000003',
  };

  it('replays the same body and rejects a different body without a second hold', async () => {
    const repo = new MemoryHolds();
    const otherStart = new Date('2026-01-12T14:30:00.000Z');
    repo.extra = {
      id: '60000000-0000-4000-8000-000000000002',
      practitionerId: requestBody.practitionerId,
      startsAt: otherStart,
      endsAt: new Date('2026-01-12T15:00:00.000Z'),
      state: 'open',
      serviceId: null,
      heldByUserId: null,
      holdExpiresAt: null,
    };
    const holds = new HoldsService(repo, 'protected', () => now);

    const first = await holds.createHold(actor, requestBody, 'same-key');
    const replay = await holds.createHold(actor, requestBody, 'same-key');

    expect(replay.replayed).toBe(true);
    expect(replay.hold).toMatchObject({ id: first.hold.id, state: 'held' });
    expect(repo.writes).toBe(1);

    await expect(
      holds.createHold(
        actor,
        { ...requestBody, startsAt: otherStart },
        'same-key',
      ),
    ).rejects.toMatchObject({ code: 'idempotency_key_reuse' });
    expect(repo.writes).toBe(1);
  });

  it('does not replay one subject response to a different subject', async () => {
    const repo = new MemoryHolds();
    const holds = new HoldsService(repo, 'protected', () => now);

    await holds.createHold(actor, requestBody, 'shared-key');
    await expect(
      holds.createHold(other, requestBody, 'shared-key'),
    ).rejects.toMatchObject({ code: 'slot_unavailable' });
    expect(repo.writes).toBe(1);
  });
});
