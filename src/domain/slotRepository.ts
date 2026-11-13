// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

export type SlotState = 'open' | 'held' | 'booked';

export type Slot = {
  id: string;
  practitionerId: string;
  startsAt: Date;
  endsAt: Date;
  state: SlotState;
};

export interface SlotRepository {
  findByPractitionerAndStart(
    practitionerId: string,
    startsAt: Date,
  ): Promise<Slot | null>;
}
