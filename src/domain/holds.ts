// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import type { Slot, SlotRepository } from './slotRepository';

export class HoldsService {
  constructor(private readonly slots: SlotRepository) {}

  findSlot(practitionerId: string, startsAt: Date): Promise<Slot | null> {
    return this.slots.findByPractitionerAndStart(practitionerId, startsAt);
  }

  createHold(actor: Actor): never {
    if (actor.id.length === 0) {
      throw new DomainError(
        'unauthorized',
        'A valid bearer token is required.',
      );
    }
    throw new DomainError(
      'internal_error',
      'POST /v1/holds is not implemented yet',
    );
  }
}
