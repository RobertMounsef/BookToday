import { readFileSync } from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CircuitBreaker } from '../src/domain/circuitBreaker';
import type { ClaimedNotification } from '../src/domain/outbox';
import { runWorker } from '../src/domain/workerLoop';

const notification: ClaimedNotification = {
  id: '80000000-0000-4000-8000-000000000051',
  appointmentId: '70000000-0000-4000-8000-000000000001',
  channel: 'email',
  payload: { kind: 'confirmation' },
  attemptCount: 0,
  correlationId: '80000000-0000-4000-8000-000000000052',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('provider circuit breaker', () => {
  it('opens for 60 seconds after five consecutive failures', () => {
    let now = 1_000;
    const breaker = new CircuitBreaker(() => now);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(breaker.recordFailure()).toBe(false);
    }
    expect(breaker.recordFailure()).toBe(true);
    expect(breaker.canCall()).toBe(false);
    now += 59_000;
    expect(breaker.canCall()).toBe(false);
    now += 1_000;
    expect(breaker.canCall()).toBe(true);
    breaker.recordSuccess();
    breaker.recordFailure();
    breaker.recordSuccess();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      breaker.recordFailure();
    }
    expect(breaker.canCall()).toBe(true);
  });

  it('does not call the provider or burn attempts while the breaker is open', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const breaker = new CircuitBreaker(() => 1_000);
    const rows = Array.from({ length: 6 }, (_, index) => ({
      ...notification,
      id: `80000000-0000-4000-8000-00000000005${index}`,
    }));
    let calls = 0;
    let sleeps = 0;
    await runWorker({
      breaker,
      claim: async () => ({
        rows,
        finish: async () => undefined,
        abort: async () => undefined,
      }),
      provider: {
        async send() {
          calls += 1;
          throw new Error('Provider returned 500\n    at provider.ts:1:1');
        },
      },
      sleep: async () => {
        sleeps += 1;
      },
      shouldStop: () => sleeps >= 2,
    });
    expect(calls).toBe(5);
    expect(breaker.canCall()).toBe(false);
    expect(logs.join(' ')).toContain('Provider circuit opened');
    expect(logs.join(' ')).not.toContain('at provider.ts');
    const booking = readFileSync(
      path.join(process.cwd(), 'src/domain/appointments.ts'),
      'utf8',
    );
    const api = readFileSync(
      path.join(process.cwd(), 'src/interface/app.ts'),
      'utf8',
    );
    expect(booking).not.toContain('CircuitBreaker');
    expect(api).not.toContain('CircuitBreaker');
  });
});
