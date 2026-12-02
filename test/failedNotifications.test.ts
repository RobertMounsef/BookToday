import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  FIND_FAILED_NOTIFICATION_SQL,
  LIST_FAILED_NOTIFICATIONS_SQL,
} from '../src/data/pgNotificationRepository';
import {
  FailedNotificationsService,
  type FailedNotification,
  type FailedNotificationRecords,
} from '../src/domain/failedNotifications';
import { Hs256Tokens } from '../src/domain/tokens';
import { createApp } from '../src/interface/app';

const clinicA = '10000000-0000-4000-8000-000000000001';
const clinicB = '10000000-0000-4000-8000-000000000099';

const staffA = {
  id: '40000000-0000-4000-8000-000000000001',
  role: 'staff' as const,
  clinicId: clinicA,
};
const staffB = {
  id: '40000000-0000-4000-8000-000000000099',
  role: 'staff' as const,
  clinicId: clinicB,
};
const patientA = {
  id: '40000000-0000-4000-8000-000000000002',
  role: 'patient' as const,
  clinicId: clinicA,
};

const failedClinicA: FailedNotification = {
  id: '80000000-0000-4000-8000-000000000001',
  appointmentId: '70000000-0000-4000-8000-000000000001',
  clinicId: clinicA,
  patientId: patientA.id,
  practitionerId: '30000000-0000-4000-8000-000000000001',
  serviceId: '20000000-0000-4000-8000-000000000001',
  startsAt: new Date('2026-01-12T14:00:00.000Z'),
  channel: 'email',
  status: 'failed',
  attemptCount: 6,
  lastError: 'Provider returned HTTP 503',
  correlationId: '90000000-0000-4000-8000-000000000001',
  createdAt: new Date('2026-01-11T15:00:00.000Z'),
};

const failedClinicB: FailedNotification = {
  ...failedClinicA,
  id: '80000000-0000-4000-8000-000000000002',
  appointmentId: '70000000-0000-4000-8000-000000000002',
  clinicId: clinicB,
};

class MemoryFailedNotificationRecords implements FailedNotificationRecords {
  constructor(private readonly rows: FailedNotification[]) {}

  async listFailedByClinic(clinicId: string): Promise<FailedNotification[]> {
    return this.rows
      .filter((row) => row.clinicId === clinicId)
      .map((row) => ({ ...row }));
  }

  async findFailedById(id: string): Promise<FailedNotification | null> {
    const found = this.rows.find((row) => row.id === id);
    return found ? { ...found } : null;
  }
}

function makeApp() {
  const tokens = new Hs256Tokens('test-secret-that-is-32-chars-long');
  const service = new FailedNotificationsService(
    new MemoryFailedNotificationRecords([failedClinicA, failedClinicB]),
  );
  return {
    tokens,
    app: createApp({ failedNotifications: service, tokens }),
  };
}

describe('failed notifications endpoint', () => {
  it('lets a staff token list failed notifications for their own clinic', async () => {
    const { app, tokens } = makeApp();
    const token = tokens.sign(staffA);

    const response = await request(app)
      .get('/v1/notifications/failed')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.notifications).toHaveLength(1);
    expect(response.body.notifications[0]).toMatchObject({
      id: failedClinicA.id,
      appointmentId: failedClinicA.appointmentId,
      channel: 'email',
      status: 'failed',
      attemptCount: 6,
      lastError: 'Provider returned HTTP 503',
    });
  });

  it('rejects a patient token with 404 not_found', async () => {
    const { app, tokens } = makeApp();
    const token = tokens.sign(patientA);

    const listResponse = await request(app)
      .get('/v1/notifications/failed')
      .set('Authorization', `Bearer ${token}`);
    expect(listResponse.status).toBe(404);
    expect(listResponse.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(listResponse.body.code).toBe('not_found');

    const itemResponse = await request(app)
      .get(`/v1/notifications/failed/${failedClinicA.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(itemResponse.status).toBe(404);
    expect(itemResponse.body.code).toBe('not_found');
  });

  it('returns 404 when staff asks for failed notifications from another clinic', async () => {
    const { app, tokens } = makeApp();
    const tokenA = tokens.sign(staffA);
    const tokenB = tokens.sign(staffB);

    const wrongClinicQuery = await request(app)
      .get(`/v1/notifications/failed?clinicId=${clinicB}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(wrongClinicQuery.status).toBe(404);
    expect(wrongClinicQuery.body.code).toBe('not_found');

    const wrongClinicItem = await request(app)
      .get(`/v1/notifications/failed/${failedClinicA.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(wrongClinicItem.status).toBe(404);
    expect(wrongClinicItem.body.code).toBe('not_found');

    const ownClinicItem = await request(app)
      .get(`/v1/notifications/failed/${failedClinicA.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(ownClinicItem.status).toBe(200);
    expect(ownClinicItem.body.id).toBe(failedClinicA.id);
  });

  it('requires a valid bearer token', async () => {
    const { app } = makeApp();
    const response = await request(app).get('/v1/notifications/failed');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('unauthorized');
  });

  it('keeps role and clinic checks in the domain service, not the controller', () => {
    const controllerSource = readFileSync(
      path.resolve(process.cwd(), 'src/interface/notificationsController.ts'),
      'utf8',
    );
    expect(controllerSource).not.toContain('.role');
    expect(controllerSource).not.toContain('actor.clinicId');
    expect(LIST_FAILED_NOTIFICATIONS_SQL).toContain("n.status = 'failed'");
    expect(LIST_FAILED_NOTIFICATIONS_SQL).toContain('p.clinic_id = $1');
    expect(FIND_FAILED_NOTIFICATION_SQL).toContain("n.status = 'failed'");
  });
});
