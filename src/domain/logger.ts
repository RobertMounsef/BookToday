// Requests travel interface -> domain -> data. Business rules live here, with no Express or SQL imports.

export type LogLevel = 'info' | 'warn' | 'error';

export type LogSink = (line: string) => void;

export type Logger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SECRET_KEY_PATTERN =
  /(password|authorization|token|secret|jwt|cookie|database_?url)/i;

export function isCorrelationUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function scrubLogString(value: string): string {
  return value
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]')
    .replace(/bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(
      /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      '[redacted]',
    )
    .replace(/[\r\n]+/g, ' ');
}

export function sanitizeLogValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return scrubLogString(value);
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeLogValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    return sanitizeLogFields(value as Record<string, unknown>);
  }
  return undefined;
}

export function sanitizeLogFields(
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      continue;
    }
    const clean = sanitizeLogValue(value);
    if (clean !== undefined) {
      safe[key] = clean;
    }
  }
  return safe;
}

export function formatLogLine(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  now: Date = new Date(),
): string {
  return JSON.stringify({
    timestamp: now.toISOString(),
    level,
    event: scrubLogString(event),
    ...sanitizeLogFields(fields),
  });
}

export function createLogger(
  sink: LogSink = (line) => {
    console.log(line);
  },
  errorSink: LogSink = (line) => {
    console.error(line);
  },
): Logger {
  return {
    info(event, fields) {
      sink(formatLogLine('info', event, fields));
    },
    warn(event, fields) {
      sink(formatLogLine('warn', event, fields));
    },
    error(event, fields) {
      errorSink(formatLogLine('error', event, fields));
    },
  };
}

export const defaultLogger = createLogger();
