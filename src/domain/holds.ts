// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import { DomainError } from './errors';
import type { Slot, SlotRepository } from './slotRepository';

export class HoldsService {
  constructor(private readonly slots: SlotRepository) {}

  findSlot(practitionerId: string, startsAt: Date): Promise<Slot | null> {
    return this.slots.findByPractitionerAndStart(practitionerId, startsAt);
  }

  createHold(): never {
    throw new DomainError(
      'internal_error',
      'POST /v1/holds is not implemented yet',
    );
  }
}
