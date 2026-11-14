// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import type { SlotState } from './slotRepository';

export type BookableSlot = {
  startsAt: Date;
  endsAt: Date;
  state: SlotState;
  holdExpiresAt: Date | null;
};

// A booked slot stays busy. A hold is busy only until hold_expires_at.
// Once that instant has passed, the slot is bookable with no sweeper.
export function isBookable(slot: BookableSlot, now: Date): boolean {
  if (slot.state === 'open') {
    return true;
  }
  if (slot.state === 'booked') {
    return false;
  }
  return (
    slot.holdExpiresAt !== null && slot.holdExpiresAt.getTime() <= now.getTime()
  );
}
