import {
  DEFAULT_DISCOVERY_RATE_LIMIT_PER_MIN,
  DEFAULT_HOLD_RATE_LIMIT_PER_MIN,
} from './domain/rateLimit';

export type HoldsLocking = 'naive' | 'protected';

export type AppConfig = {
  port: number;
  nodeEnv: string;
  databaseUrl: string;
  jwtSecret: string;
  holdsLocking: HoldsLocking;
  holdRateLimitPerMin: number;
  discoveryRateLimitPerMin: number;
};

// The process reads configuration only from the environment. Callers that
// load a local .env file must do that before calling loadConfig.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env.PORT);
  if (!env.PORT || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('PORT must be set to an integer from 1 to 65535');
  }

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL must be set');
  }

  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters');
  }

  return {
    port,
    nodeEnv:
      env.NODE_ENV && env.NODE_ENV.length > 0 ? env.NODE_ENV : 'development',
    databaseUrl,
    jwtSecret,
    holdsLocking: lockingMode(env.HOLDS_LOCKING),
    holdRateLimitPerMin: positiveInteger(
      env.HOLD_RATE_LIMIT_PER_MIN,
      DEFAULT_HOLD_RATE_LIMIT_PER_MIN,
      'HOLD_RATE_LIMIT_PER_MIN',
    ),
    discoveryRateLimitPerMin: positiveInteger(
      env.DISCOVERY_RATE_LIMIT_PER_MIN,
      DEFAULT_DISCOVERY_RATE_LIMIT_PER_MIN,
      'DISCOVERY_RATE_LIMIT_PER_MIN',
    ),
  };
}

function positiveInteger(
  raw: string | undefined,
  fallback: number,
  name: string,
): number {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function lockingMode(value: string | undefined): HoldsLocking {
  if (value === 'naive') {
    return 'naive';
  }
  if (value === undefined || value === '' || value === 'protected') {
    return 'protected';
  }
  throw new Error('HOLDS_LOCKING must be naive or protected');
}
