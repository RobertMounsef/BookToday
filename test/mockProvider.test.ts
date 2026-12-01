import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  httpProvider,
  providerOrigin,
  providerRequest,
} from '../src/domain/httpProvider';
import { startMockProvider } from '../src/mockProvider';
import type { ClaimedNotification } from '../src/domain/outbox';
import { providerFromEnv } from '../src/worker';

const notification: ClaimedNotification = {
  id: '80000000-0000-4000-8000-000000000031',
  appointmentId: '70000000-0000-4000-8000-000000000001',
  channel: 'email',
  payload: { kind: 'confirmation' },
  attemptCount: 0,
  correlationId: '80000000-0000-4000-8000-000000000032',
};

describe('mock provider', () => {
  it('accepts only the messages path and can delay or fail', async () => {
    const slow = await startMockProvider({
      host: '127.0.0.1',
      delayMs: 50,
      status: 200,
    });
    const started = Date.now();
    const ok = await fetch(`${slow.url}/messages`, { method: 'POST' });
    expect(ok.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(40);
    const missing = await fetch(`${slow.url}/anywhere`, { method: 'POST' });
    expect(missing.status).toBe(404);
    await slow.close();

    const failing = await startMockProvider({
      host: '127.0.0.1',
      status: 503,
    });
    const failed = await fetch(`${failing.url}/messages`, { method: 'POST' });
    expect(failed.status).toBe(503);
    await failing.close();
  });

  it('keeps the provider address in the worker environment', () => {
    expect(providerOrigin('http://provider:4000')).toBe('http://provider:4000');
    expect(providerOrigin('https://sandbox.example/send')).toBe(
      'https://sandbox.example',
    );
    expect(() => providerOrigin('file:///etc/passwd')).toThrow(/http/);
    expect(() => providerOrigin('http://user:secret@provider:4000')).toThrow(
      /password/,
    );
    const request = providerRequest(notification, 'http://provider:4000');
    expect(request.url).toBe('http://provider:4000/messages');
    expect(request.headers['idempotency-key']).toBe(notification.id);
    const booking = readFileSync(
      path.join(process.cwd(), 'src/domain/appointments.ts'),
      'utf8',
    );
    expect(booking).not.toContain('PROVIDER_URL');
    const compose = readFileSync(
      path.join(process.cwd(), 'docker-compose.yml'),
      'utf8',
    );
    expect(compose).toContain('dist/mockProvider.js');
    expect(compose).toContain('PROVIDER_URL:');
  });

  it('posts to the configured origin and nowhere else', async () => {
    const calls: string[] = [];
    const provider = httpProvider(
      'http://provider:4000/messages',
      async (url) => {
        calls.push(String(url));
        return new Response(JSON.stringify({ accepted: true }), {
          status: 200,
        });
      },
    );
    await provider.send(notification);
    expect(calls).toEqual(['http://provider:4000/messages']);
    expect(providerFromEnv({}).send).toBeTypeOf('function');
    const unset = providerFromEnv({});
    await expect(unset.send(notification)).resolves.toBeUndefined();
  });
});
