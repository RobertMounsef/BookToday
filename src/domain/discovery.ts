// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

import { isBookable, type BookableSlot } from './bookable';

export type PractitionerSummary = {
  id: string;
  name: string;
  clinicId: string;
};

export type AvailabilityQuery = {
  practitionerId: string;
  serviceId: string;
  from: Date;
  to: Date;
};

export interface DiscoveryRepository {
  listPractitioners(
    clinicId: string,
    serviceId: string,
  ): Promise<PractitionerSummary[]>;
  listSlots(query: AvailabilityQuery): Promise<BookableSlot[]>;
}

export class DiscoveryService {
  constructor(
    private readonly discovery: DiscoveryRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  listPractitioners(
    clinicId: string,
    serviceId: string,
  ): Promise<PractitionerSummary[]> {
    return this.discovery.listPractitioners(clinicId, serviceId);
  }

  async listAvailability(query: AvailabilityQuery): Promise<BookableSlot[]> {
    const slots = await this.discovery.listSlots(query);
    const now = this.now();
    return slots.filter((slot) => isBookable(slot, now));
  }
}
