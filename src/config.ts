export type AppConfig = {
  port: number;
  nodeEnv: string;
  databaseUrl: string;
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

  return {
    port,
    nodeEnv:
      env.NODE_ENV && env.NODE_ENV.length > 0 ? env.NODE_ENV : 'development',
    databaseUrl,
  };
}
