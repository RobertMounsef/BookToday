// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import {
  createNaiveHold,
  visibleRacePause,
  type Hold,
  type HoldRequest,
} from './naiveHolds';
import {
  createProtectedHold,
  type ProtectedHoldRepository,
} from './protectedHolds';

export type HoldsLocking = 'naive' | 'protected';

export class HoldsService {
  constructor(
    private readonly holds: ProtectedHoldRepository,
    private readonly locking: HoldsLocking = 'protected',
    private readonly now: () => Date = () => new Date(),
    private readonly pause: () => Promise<void> = visibleRacePause,
  ) {}

  async createHold(actor: Actor, request: HoldRequest): Promise<Hold> {
    if (actor.id.length === 0) {
      throw new DomainError(
        'unauthorized',
        'A valid bearer token is required.',
      );
    }
    if (this.locking === 'naive') {
      return createNaiveHold(
        this.holds,
        actor,
        request,
        this.now(),
        this.pause,
      );
    }
    return createProtectedHold(this.holds, actor, request, this.now());
  }
}
