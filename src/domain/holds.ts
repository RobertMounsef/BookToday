// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { Actor } from './actor';
import { DomainError } from './errors';
import {
  createNaiveHold,
  visibleRacePause,
  type Hold,
  type HoldRequest,
  type NaiveHoldRepository,
} from './naiveHolds';

export type HoldsLocking = 'naive' | 'protected';

export class HoldsService {
  constructor(
    private readonly holds: NaiveHoldRepository,
    private readonly locking: HoldsLocking = 'naive',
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
    if (this.locking === 'protected') {
      throw new Error(
        'HOLDS_LOCKING=protected is not available until the row-locked handler exists',
      );
    }
    return createNaiveHold(this.holds, actor, request, this.now(), this.pause);
  }
}
