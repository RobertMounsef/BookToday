import { describe, expect, it } from 'vitest';
import { Hs256Tokens } from '../src/domain/tokens';
import { clinicDayRange } from '../web/src/clinicDay';
import { formatClinicRange, formatClinicTime } from '../web/src/formatWhen';
import { reuseOrCreate } from '../web/src/submitKey';
import { roleOf } from '../web/src/tokenRole';

describe('test page helpers', () => {
  it('reuses one idempotency key across a double submit', () => {
    let created = 0;
    const create = () => {
      created += 1;
      return 'key-1';
    };
    const first = reuseOrCreate(null, create);
    const second = reuseOrCreate(first, create);
    expect(second).toBe(first);
    expect(created).toBe(1);
  });

  it('reads the role claim the test page uses to pick a view', () => {
    const token = new Hs256Tokens('local-only-demo-jwt-secret-value').sign({
      id: '40000000-0000-4000-8000-000000000001',
      role: 'staff',
      clinicId: '10000000-0000-4000-8000-000000000001',
    });
    expect(roleOf(token)).toBe('staff');
  });

  it('shows a slot as a Toronto weekday and clock time', () => {
    expect(formatClinicTime('2026-11-16T14:00:00.000Z')).toBe(
      'Mon, Nov 16, 9:00 AM',
    );
    expect(
      formatClinicRange('2026-11-16T14:00:00.000Z', '2026-11-16T14:30:00.000Z'),
    ).toBe('Mon, Nov 16, 9:00 AM to 9:30 AM');
  });

  it('uses the America/Toronto calendar day', () => {
    const range = clinicDayRange(new Date('2026-11-14T15:00:00.000Z'));
    expect(range.from.toISOString()).toBe('2026-11-14T05:00:00.000Z');
    expect(range.to.toISOString()).toBe('2026-11-15T05:00:00.000Z');
  });
});
