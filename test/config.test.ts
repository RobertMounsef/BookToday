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
    });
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
