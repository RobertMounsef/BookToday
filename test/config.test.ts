import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const baseEnv = {
  PORT: '3000',
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://booktoday:booktoday@localhost:5433/booktoday',
};

describe('loadConfig', () => {
  it('reads the port and database url from the environment', () => {
    expect(loadConfig(baseEnv)).toEqual({
      port: 3000,
      nodeEnv: 'test',
      databaseUrl: baseEnv.DATABASE_URL,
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
});
