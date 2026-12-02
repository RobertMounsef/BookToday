// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import {
  defaultLogger,
  isCorrelationUuid,
  type Logger,
} from '../domain/logger';

export function correlationMiddleware(
  logger: Logger = defaultLogger,
): RequestHandler {
  return (req, res, next) => {
    const incoming = req.header('x-correlation-id')?.trim();
    const correlationId =
      incoming && isCorrelationUuid(incoming) ? incoming : randomUUID();
    res.locals.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);

    const startedAt = Date.now();
    res.on('finish', () => {
      logger.info('http_request', {
        correlationId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });

    next();
  };
}
