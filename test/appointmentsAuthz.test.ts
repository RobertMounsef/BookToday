import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  AppointmentsService,
  recordConfirmationNotification,
  type Appointment,
  type AppointmentRecords,
} from '../src/domain/appointments';
import type { ConfirmRepository } from '../src/domain/appointments';
import type { NotificationDraft } from '../src/domain/outbox';
import { CANCEL_APPOINTMENT_SQL } from '../src/data/pgAppointmentRepository';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const patient = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: '10000000-0000-4000-8000-000000000001',
};
const otherPatient = {
  id: '40000000-0000-4000-8000-000000000003',
  role: 'patient' as const,
  clinicId: patient.clinicId,
};
const staff = {
  id: '40000000-0000-4000-8000-000000000001',
  role: 'staff' as const,
  clinicId: patient.clinicId,
};
const otherClinicStaff = {
  id: '40000000-0000-4000-8000-000000000099',
  role: 'staff' as const,
  clinicId: '10000000-0000-4000-8000-000000000099',
};
const appointmentId = '70000000-0000-4000-8000-000000000001';

function booked(version = 0): Appointment {
  return {
    id: appointmentId,
    patientId: patient.id,
    practitionerId: '30000000-0000-4000-8000-000000000001',
    serviceId: '20000000-0000-4000-8000-000000000001',
    clinicId: patient.clinicId,
    startsAt: new Date('2026-01-12T14:00:00.000Z'),
    endsAt: new Date('2026-01-12T14:30:00.000Z'),
    state: 'booked',
    version,
  };
}

class MemoryRecords implements AppointmentRecords {
  row = booked();
  writes = 0;

  async findById(id: string): Promise<Appointment | null> {
    return id === this.row.id ? { ...this.row } : null;
  }

  async listBetween(): Promise<Appointment[]> {
    return [{ ...this.row }];
  }

  async cancel(input: {
    id: string;
    version: number;
    notification: NotificationDraft;
  }): Promise<Appointment | null> {
    if (input.id !== this.row.id || input.version !== this.row.version) {
      return null;
    }
    this.writes += 1;
    this.row = {
      ...this.row,
      state: 'cancelled',
      version: this.row.version + 1,
    };
    return { ...this.row };
  }
}

const unusedBookings = {} as ConfirmRepository;

describe('appointment authorization', () => {
  it('returns the appointment to the patient and to staff of that clinic', async () => {
    const records = new MemoryRecords();
    const service = new AppointmentsService(
      unusedBookings,
      () => new Date(),
      recordConfirmationNotification,
      records,
    );

    await expect(service.get(patient, appointmentId)).resolves.toMatchObject({
      id: appointmentId,
      state: 'booked',
    });
    await expect(service.get(staff, appointmentId)).resolves.toMatchObject({
      id: appointmentId,
    });
  });

  it('hides another patient and another clinic with not_found before any write', async () => {
    const records = new MemoryRecords();
    const cancel = vi.spyOn(records, 'cancel');
    const service = new AppointmentsService(
      unusedBookings,
      () => new Date(),
      recordConfirmationNotification,
      records,
    );

    await expect(
      service.get(otherPatient, appointmentId),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      service.cancel(otherClinicStaff, appointmentId, 0),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(cancel).not.toHaveBeenCalled();
    expect(records.row.state).toBe('booked');
  });

  it('fails when the service does not authorize and the controller is the only check', async () => {
    const controller = readFileSync(
      path.resolve(process.cwd(), 'src/interface/appointmentsController.ts'),
      'utf8',
    );
    expect(controller).not.toContain('assertCanAct');
    const records = new MemoryRecords();
    const service = new AppointmentsService(
      unusedBookings,
      () => new Date(),
      recordConfirmationNotification,
      records,
    );
    await expect(
      service.get(otherPatient, appointmentId),
    ).rejects.toMatchObject({
      code: 'not_found',
      message: 'Appointment not found.',
    });
  });

  it('cancels with the version and leaves a stale caller on 409', async () => {
    const records = new MemoryRecords();
    const notices: Appointment[] = [];
    const service = new AppointmentsService(
      unusedBookings,
      () => new Date(),
      recordConfirmationNotification,
      records,
      (appointment) => {
        notices.push(appointment);
      },
    );

    const cancelled = await service.cancel(patient, appointmentId, 0);
    expect(cancelled).toMatchObject({ state: 'cancelled', version: 1 });
    expect(records.writes).toBe(1);
    await expect(service.cancel(staff, appointmentId, 0)).rejects.toMatchObject(
      { code: 'stale_appointment' },
    );
    expect(records.writes).toBe(1);
    await expect(service.get(patient, appointmentId)).resolves.toMatchObject({
      state: 'cancelled',
      version: 1,
    });
    expect(notices).toHaveLength(1);
  });

  it('lists only appointments the actor may see', async () => {
    const own = booked();
    const foreignClinic = {
      ...booked(),
      id: '70000000-0000-4000-8000-000000000002',
      clinicId: otherClinicStaff.clinicId,
      patientId: '40000000-0000-4000-8000-000000000088',
    };
    const records: AppointmentRecords = {
      async findById() {
        return null;
      },
      async listBetween() {
        return [own, foreignClinic];
      },
      async cancel() {
        return null;
      },
    };
    const service = new AppointmentsService(
      unusedBookings,
      () => new Date(),
      recordConfirmationNotification,
      records,
    );
    const from = new Date('2026-01-12T00:00:00.000Z');
    const to = new Date('2026-01-13T00:00:00.000Z');
    await expect(service.list(patient, from, to)).resolves.toEqual([own]);
    await expect(service.list(staff, from, to)).resolves.toEqual([own]);
    await expect(service.list(otherClinicStaff, from, to)).resolves.toEqual([
      foreignClinic,
    ]);
  });

  it('uses a version predicate so a lost update changes zero rows', () => {
    expect(CANCEL_APPOINTMENT_SQL).toMatch(
      /UPDATE appointments[\s\S]*WHERE id = \$1 AND version = \$2/,
    );
  });
});

describe('appointment HTTP authorization', () => {
  const tokens = new Hs256Tokens('local-only-demo-jwt-secret-value');

  function appFor(records: MemoryRecords) {
    return createApp({
      tokens,
      appointments: new AppointmentsService(
        unusedBookings,
        () => new Date(),
        recordConfirmationNotification,
        records,
      ),
    });
  }

  it('reads and cancels for the patient', async () => {
    const records = new MemoryRecords();
    const app = appFor(records);
    const bearer = `Bearer ${tokens.sign(patient)}`;

    const read = await request(app)
      .get(`/v1/appointments/${appointmentId}`)
      .set('Authorization', bearer);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({
      id: appointmentId,
      state: 'booked',
      version: 0,
    });
    expect(read.body.clinicId).toBeUndefined();

    const cancelled = await request(app)
      .delete(`/v1/appointments/${appointmentId}`)
      .query({ version: 0 })
      .set('Authorization', bearer);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ state: 'cancelled', version: 1 });
  });

  it('returns 404 problem+json for another patient and another clinic', async () => {
    const app = appFor(new MemoryRecords());

    const other = await request(app)
      .get(`/v1/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${tokens.sign(otherPatient)}`);
    expect(other.status).toBe(404);
    expect(other.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(other.body).toMatchObject({ status: 404, code: 'not_found' });

    const foreignClinic = await request(app)
      .delete(`/v1/appointments/${appointmentId}`)
      .query({ version: 0 })
      .set('Authorization', `Bearer ${tokens.sign(otherClinicStaff)}`);
    expect(foreignClinic.status).toBe(404);
    expect(foreignClinic.body.code).toBe('not_found');
  });

  it('returns 409 when the version is stale', async () => {
    const records = new MemoryRecords();
    records.row = booked(2);
    const app = appFor(records);
    const response = await request(app)
      .delete(`/v1/appointments/${appointmentId}`)
      .query({ version: 1 })
      .set('Authorization', `Bearer ${tokens.sign(patient)}`);

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'stale_appointment',
      detail: 'The appointment was updated by someone else.',
    });
    expect(records.row.state).toBe('booked');
  });
});
