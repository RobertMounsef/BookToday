// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import type { RequestHandler } from 'express';
import { DomainError } from '../domain/errors';
import type { HealthService } from '../domain/health';

export function livenessController(): RequestHandler {
  return (_req, res) => {
    res.status(200).json({ status: 'ok' });
  };
}

export function readinessController(health?: HealthService): RequestHandler {
  return async (_req, res, next) => {
    if (!health) {
      next(new DomainError('service_unavailable', 'Service is not ready.'));
      return;
    }
    try {
      const report = await health.checkReady();
      if (!report.ready) {
        next(new DomainError('service_unavailable', 'Service is not ready.'));
        return;
      }
      res.status(200).json({ status: 'ready' });
    } catch {
      next(new DomainError('service_unavailable', 'Service is not ready.'));
    }
  };
}
