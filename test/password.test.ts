import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/domain/password';

describe('hashPassword', () => {
  it('stores a scrypt hash instead of the plain password', async () => {
    const stored = await hashPassword('demo-patient');

    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(stored).not.toContain('demo-patient');
    expect(await verifyPassword('demo-patient', stored)).toBe(true);
    expect(await verifyPassword('wrong-password', stored)).toBe(false);
  });
});
