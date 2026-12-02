import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const baseEnv = {
  PORT: '3000',
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://booktoday:booktoday@localhost:5433/booktoday',
  JWT_SECRET: 'local-only-demo-jwt-secret-value',
};

describe('loadConfig', () => {
  it('reads the port and database url from the environment', () => {
    expect(loadConfig(baseEnv)).toEqual({
      port: 3000,
      nodeEnv: 'test',
      databaseUrl: baseEnv.DATABASE_URL,
      jwtSecret: baseEnv.JWT_SECRET,
      holdsLocking: 'protected',
      holdRateLimitPerMin: 10,
      discoveryRateLimitPerMin: 60,
    });
  });

  it('reads custom rate limits from the environment and rejects invalid values', () => {
    expect(
      loadConfig({
        ...baseEnv,
        HOLD_RATE_LIMIT_PER_MIN: '25',
        DISCOVERY_RATE_LIMIT_PER_MIN: '120',
      }),
    ).toMatchObject({
      holdRateLimitPerMin: 25,
      discoveryRateLimitPerMin: 120,
    });

    expect(() =>
      loadConfig({ ...baseEnv, HOLD_RATE_LIMIT_PER_MIN: '0' }),
    ).toThrow(/HOLD_RATE_LIMIT_PER_MIN/);
    expect(() =>
      loadConfig({ ...baseEnv, DISCOVERY_RATE_LIMIT_PER_MIN: 'abc' }),
    ).toThrow(/DISCOVERY_RATE_LIMIT_PER_MIN/);
  });

  it('rejects a missing port', () => {
    expect(() => loadConfig({ ...baseEnv, PORT: '' })).toThrow(/PORT/);
  });

  it('rejects a missing database url', () => {
    expect(() => loadConfig({ ...baseEnv, DATABASE_URL: '' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects a missing signing secret', () => {
    expect(() => loadConfig({ ...baseEnv, JWT_SECRET: '' })).toThrow(
      /JWT_SECRET/,
    );
  });
});
