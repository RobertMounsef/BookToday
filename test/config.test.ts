import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('reads the port from the environment', () => {
    expect(loadConfig({ PORT: '3000', NODE_ENV: 'test' })).toEqual({
      port: 3000,
      nodeEnv: 'test',
    });
  });

  it('rejects a missing port', () => {
    expect(() => loadConfig({ NODE_ENV: 'test' })).toThrow(/PORT/);
  });
});
