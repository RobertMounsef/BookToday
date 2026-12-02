// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import path from 'path';
import express, { type RequestHandler } from 'express';
import { middleware } from 'express-openapi-validator';
import type { AppointmentsService } from '../domain/appointments';
import type { AuthService } from '../domain/auth';
import type { DiscoveryService } from '../domain/discovery';
import { DomainError } from '../domain/errors';
import type { FailedNotificationsService } from '../domain/failedNotifications';
import type { HealthService } from '../domain/health';
import type { HoldsService } from '../domain/holds';
import type { Logger } from '../domain/logger';
import {
  DEFAULT_DISCOVERY_RATE_LIMIT_PER_MIN,
  DEFAULT_HOLD_RATE_LIMIT_PER_MIN,
  RateLimiter,
  RateLimitSwitch,
} from '../domain/rateLimit';
import type { Hs256Tokens } from '../domain/tokens';
import {
  cancelAppointmentController,
  createAppointmentController,
  getAppointmentController,
  listAppointmentsController,
  rescheduleAppointmentController,
} from './appointmentsController';
import { createTokenController } from './authController';
import { correlationMiddleware } from './correlationMiddleware';
import {
  createAvailabilityController,
  createPractitionerController,
} from './discoveryController';
import { createHoldController } from './holdsController';
import { livenessController, readinessController } from './healthController';
import {
  getFailedNotificationController,
  listFailedNotificationsController,
} from './notificationsController';
import { problemErrorHandler, sendProblem } from './problem';
import { rateLimitByActor, rateLimitByIp } from './rateLimitMiddleware';
import {
  readRateLimitSwitchController,
  setRateLimitSwitchController,
} from './rateLimitSwitchController';
import { requireActor } from './requireActor';

export type AppDependencies = {
  // Lets a test prove a rejected request never reaches the hold handler.
  createHold?: RequestHandler;
  holds?: HoldsService;
  appointments?: AppointmentsService;
  failedNotifications?: FailedNotificationsService;
  discovery?: DiscoveryService;
  auth?: AuthService;
  tokens?: Hs256Tokens;
  health?: HealthService;
  holdRateLimit?: RateLimiter;
  discoveryRateLimit?: RateLimiter;
  rateLimitSwitch?: RateLimitSwitch;
  logger?: Logger;
};

export function createApp(deps: AppDependencies = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  const rateLimitSwitch = deps.rateLimitSwitch ?? new RateLimitSwitch();
  const guard: RequestHandler = deps.tokens
    ? requireActor(deps.tokens)
    : (_req, _res, next) => {
        next(
          new DomainError('unauthorized', 'A valid bearer token is required.'),
        );
      };

  app.use(correlationMiddleware(deps.logger));
  app.use(express.json());
  // Outside the OpenAPI contract. Staff uses it to pause the limit for the race.
  app.get(
    '/demo/rate-limit',
    guard,
    readRateLimitSwitchController(rateLimitSwitch),
  );
  app.post(
    '/demo/rate-limit',
    guard,
    setRateLimitSwitchController(rateLimitSwitch),
  );

  app.use(
    middleware({
      apiSpec: path.resolve(process.cwd(), 'openapi.yaml'),
      validateRequests: true,
      validateResponses: false,
      // This middleware checks the OpenAPI shape. requireActor verifies the JWT.
      validateSecurity: false,
    }),
  );

  app.get('/healthz', livenessController());
  app.get('/readyz', readinessController(deps.health));

  if (deps.auth) {
    app.post('/v1/auth/token', createTokenController(deps.auth));
  }

  const discoveryLimit = rateLimitByIp(
    deps.discoveryRateLimit ??
      new RateLimiter({ limit: DEFAULT_DISCOVERY_RATE_LIMIT_PER_MIN }),
    rateLimitSwitch,
  );
  if (deps.discovery) {
    app.get(
      '/v1/practitioners',
      discoveryLimit,
      createPractitionerController(deps.discovery),
    );
    app.get(
      '/v1/availability',
      discoveryLimit,
      createAvailabilityController(deps.discovery),
    );
  }

  const holdLimit = rateLimitByActor(
    deps.holdRateLimit ??
      new RateLimiter({ limit: DEFAULT_HOLD_RATE_LIMIT_PER_MIN }),
    rateLimitSwitch,
  );

  // The guard runs after OpenAPI validation, so a bad body is still 400.
  const createHold =
    deps.createHold ??
    (deps.holds
      ? createHoldController(deps.holds)
      : (((_req, _res, next) => {
          next(
            new DomainError(
              'internal_error',
              'POST /v1/holds is not implemented yet',
            ),
          );
        }) satisfies RequestHandler));
  app.post('/v1/holds', guard, holdLimit, createHold);
  if (deps.appointments) {
    app.post(
      '/v1/appointments',
      guard,
      createAppointmentController(deps.appointments),
    );
    app.get(
      '/v1/appointments',
      guard,
      listAppointmentsController(deps.appointments),
    );
    app.get(
      '/v1/appointments/:id',
      guard,
      getAppointmentController(deps.appointments),
    );
    app.delete(
      '/v1/appointments/:id',
      guard,
      cancelAppointmentController(deps.appointments),
    );
    app.post(
      '/v1/appointments/:id/reschedule',
      guard,
      rescheduleAppointmentController(deps.appointments),
    );
  }
  if (deps.failedNotifications) {
    app.get(
      '/v1/notifications/failed',
      guard,
      listFailedNotificationsController(deps.failedNotifications),
    );
    app.get(
      '/v1/notifications/failed/:id',
      guard,
      getFailedNotificationController(deps.failedNotifications),
    );
  }

  app.use((_req, res) => {
    sendProblem(res, 404, 'not_found', 'Not found');
  });
  app.use(problemErrorHandler);
  return app;
}
