import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { cancelInTransaction } from '../src/data/pgAppointmentRepository';
import { applyDeliveryUpdate } from '../src/data/pgNotificationRepository';
import { providerRequest } from '../src/domain/httpProvider';
import type { ClaimedNotification } from '../src/domain/outbox';
import {
  DEFAULT_REMINDER_DROP_BEFORE_MS,
  DEFAULT_REMINDER_LEAD_MS,
  reminderDemoDelayMs,
  reminderDraft,
  reminderMillis,
  shouldDropReminder,
} from '../src/domain/reminders';
import { runWorker } from '../src/domain/workerLoop';

const appointmentId = '70000000-0000-4000-8000-000000000001';
const startsAt = new Date('2026-01-13T15:00:00.000Z');

function reminderRow(
  starts: string,
  id = '80000000-0000-4000-8000-000000000061',
): ClaimedNotification {
  return {
    id,
    appointmentId,
    channel: 'email',
    payload: { kind: 'reminder', appointmentId, startsAt: starts },
    attemptCount: 0,
    correlationId: '80000000-0000-4000-8000-000000000062',
  };
}

describe('reminders', () => {
  it('schedules a reminder one day before the appointment', () => {
    expect(DEFAULT_REMINDER_LEAD_MS).toBe(24 * 60 * 60 * 1000);
    expect(DEFAULT_REMINDER_DROP_BEFORE_MS).toBe(60 * 60 * 1000);
    const draft = reminderDraft(
      { id: appointmentId, startsAt },
      DEFAULT_REMINDER_LEAD_MS,
    );
    expect(draft.payload.kind).toBe('reminder');
    expect(draft.nextAttemptAt?.toISOString()).toBe('2026-01-12T15:00:00.000Z');
    const now = new Date('2026-01-01T00:00:00.000Z');
    const soon = reminderDraft(
      { id: appointmentId, startsAt },
      DEFAULT_REMINDER_LEAD_MS,
      { now, demoDelayMs: 5000 },
    );
    expect(soon.nextAttemptAt?.toISOString()).toBe('2026-01-01T00:00:05.000Z');
    expect(soon.payload.demoDrop).toBeUndefined();
    const immediate = reminderDraft(
      { id: appointmentId, startsAt },
      DEFAULT_REMINDER_LEAD_MS,
      { now, demoDelayMs: 0 },
    );
    expect(immediate.nextAttemptAt?.toISOString()).toBe(now.toISOString());
    expect(
      shouldDropReminder(
        immediate.payload,
        now,
        DEFAULT_REMINDER_DROP_BEFORE_MS,
      ),
    ).toBe(true);
    expect(reminderDemoDelayMs({})).toBeUndefined();
    expect(reminderDemoDelayMs({ REMINDER_DEMO_DELAY_MS: '5000' })).toBe(5000);
    expect(reminderMillis('5000', DEFAULT_REMINDER_LEAD_MS)).toBe(5000);
    expect(reminderMillis(undefined, DEFAULT_REMINDER_LEAD_MS)).toBe(
      DEFAULT_REMINDER_LEAD_MS,
    );
    expect(() => reminderMillis('-1', DEFAULT_REMINDER_LEAD_MS)).toThrow(
      /milliseconds/,
    );
  });

  it('drops a reminder that is still unsent one hour before the appointment', () => {
    const now = new Date('2026-01-13T14:30:00.000Z');
    expect(
      shouldDropReminder(
        { kind: 'reminder', startsAt: startsAt.toISOString() },
        now,
        DEFAULT_REMINDER_DROP_BEFORE_MS,
      ),
    ).toBe(true);
    expect(
      shouldDropReminder(
        { kind: 'reminder', startsAt: startsAt.toISOString() },
        new Date('2026-01-12T15:00:00.000Z'),
        DEFAULT_REMINDER_DROP_BEFORE_MS,
      ),
    ).toBe(false);
    expect(
      shouldDropReminder(
        { kind: 'confirmation' },
        now,
        DEFAULT_REMINDER_DROP_BEFORE_MS,
      ),
    ).toBe(false);
  });

  it('uses the same provider call for a reminder and skips one that is too late', async () => {
    const now = Date.now();
    const late = reminderRow(new Date(now + 30 * 60 * 1000).toISOString());
    const due = reminderRow(
      new Date(now + 25 * 60 * 60 * 1000).toISOString(),
      '80000000-0000-4000-8000-000000000063',
    );
    const request = providerRequest(due, 'http://provider:4000');
    expect(request.headers['idempotency-key']).toBe(due.id);
    expect(request.url).toBe('http://provider:4000/messages');
    const sent: string[] = [];
    const finished: string[] = [];
    let polls = 0;
    await runWorker({
      claim: async () => {
        polls += 1;
        return {
          rows: polls === 1 ? [late, due] : [],
          finish: async (results) => {
            finished.push(...results.map((result) => result.outcome));
          },
          abort: async () => undefined,
        };
      },
      provider: {
        async send(notification) {
          sent.push(notification.id);
        },
      },
      sleep: async () => undefined,
      shouldStop: () => polls >= 2,
      dropBeforeMs: DEFAULT_REMINDER_DROP_BEFORE_MS,
    });
    expect(sent).toEqual([due.id]);
    expect(finished).toEqual(['dropped', 'sent']);
    const worker = readFileSync(
      path.join(process.cwd(), 'src/worker.ts'),
      'utf8',
    );
    expect(worker).toContain('providerFromEnv');
    expect(worker).not.toContain('fetch(');
    const calls: { sql: string; params: unknown[] }[] = [];
    await applyDeliveryUpdate(
      {
        async query(sql: string, params?: unknown[]) {
          calls.push({ sql, params: params ?? [] });
          return { rows: [] };
        },
      },
      { id: late.id, outcome: 'dropped' },
    );
    expect(calls[0]?.sql).toContain("status = 'dropped'");
    expect(calls[0]?.sql).not.toContain(late.id);
  });

  it('drops a pending reminder when the appointment is cancelled', async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const client = {
      async query(sql: string, params?: unknown[]) {
        calls.push({ sql, params: params ?? [] });
        if (sql.includes('UPDATE appointments')) {
          return {
            rows: [{ id: appointmentId, time_slot_id: 'slot-1' }],
          };
        }
        if (sql.startsWith('SELECT appointment.id')) {
          return {
            rows: [
              {
                id: appointmentId,
                patient_id: '40000000-0000-4000-8000-000000000002',
                practitioner_id: '30000000-0000-4000-8000-000000000001',
                service_id: '20000000-0000-4000-8000-000000000001',
                clinic_id: '10000000-0000-4000-8000-000000000001',
                starts_at: startsAt,
                ends_at: new Date('2026-01-13T15:30:00.000Z'),
                state: 'cancelled',
                version: 2,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    await cancelInTransaction(client as unknown as import('pg').Client, {
      id: appointmentId,
      version: 1,
      notification: {
        appointmentId,
        channel: 'email',
        payload: { kind: 'cancellation', appointmentId },
        correlationId: '80000000-0000-4000-8000-000000000064',
      },
    });
    const drop = calls.find((call) => call.sql.includes("kind' = 'reminder'"));
    const commitAt = calls.findIndex((call) => call.sql === 'COMMIT');
    const dropAt = calls.findIndex((call) =>
      call.sql.includes("kind' = 'reminder'"),
    );
    expect(drop?.params).toEqual([appointmentId]);
    expect(drop?.sql).not.toContain(appointmentId);
    expect(dropAt).toBeGreaterThan(0);
    expect(dropAt).toBeLessThan(commitAt);

    const stale: string[] = [];
    await cancelInTransaction(
      {
        async query(sql: string) {
          stale.push(sql);
          return { rows: [] };
        },
      } as unknown as import('pg').Client,
      {
        id: appointmentId,
        version: 1,
        notification: {
          appointmentId,
          channel: 'email',
          payload: { kind: 'cancellation', appointmentId },
          correlationId: '80000000-0000-4000-8000-000000000065',
        },
      },
    );
    expect(stale.some((sql) => sql.includes('reminder'))).toBe(false);
  });
});
