import { describe, expect, it } from 'vitest';
import { DomainError } from '../src/domain/errors';
import { HoldsService } from '../src/domain/holds';
import type { Slot, SlotRepository } from '../src/domain/slotRepository';

describe('HoldsService', () => {
  it('loads a slot through the repository interface', async () => {
    const slot: Slot = {
      id: 'slot-1',
      practitionerId: 'practitioner-1',
      startsAt: new Date('2026-01-12T14:00:00.000Z'),
      endsAt: new Date('2026-01-12T14:30:00.000Z'),
      state: 'open',
    };
    const slots: SlotRepository = {
      async findByPractitionerAndStart() {
        return slot;
      },
    };

    await expect(
      new HoldsService(slots).findSlot(slot.practitionerId, slot.startsAt),
    ).resolves.toBe(slot);
  });

  it('reports an unimplemented hold with a stable domain code', () => {
    const slots: SlotRepository = {
      async findByPractitionerAndStart() {
        throw new Error('SELECT should not run');
      },
    };

    expect(() => new HoldsService(slots).createHold()).toThrow(DomainError);
    expect(() => new HoldsService(slots).createHold()).toThrow(
      expect.objectContaining({ code: 'internal_error' }),
    );
  });
});
