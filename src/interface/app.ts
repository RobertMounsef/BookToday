// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import path from 'path';
import express, { type RequestHandler } from 'express';
import { middleware } from 'express-openapi-validator';
import type { AuthService } from '../domain/auth';
import type { DiscoveryService } from '../domain/discovery';
import { DomainError } from '../domain/errors';
import { HoldsService } from '../domain/holds';
import type { SlotRepository } from '../domain/slotRepository';
import type { Hs256Tokens } from '../domain/tokens';
import { createTokenController } from './authController';
import {
  createAvailabilityController,
  createPractitionerController,
} from './discoveryController';
import { createHoldController } from './holdsController';
import { problemErrorHandler, sendProblem } from './problem';
import { requireActor } from './requireActor';

const unconfiguredSlots: SlotRepository = {
  async findByPractitionerAndStart() {
    return null;
  },
};

export type AppDependencies = {
  // Lets a test prove a rejected request never reaches the hold handler.
  createHold?: RequestHandler;
  holds?: HoldsService;
  discovery?: DiscoveryService;
  auth?: AuthService;
  tokens?: Hs256Tokens;
};

export function createApp(deps: AppDependencies = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.use(
    middleware({
      apiSpec: path.resolve(process.cwd(), 'openapi.yaml'),
      validateRequests: true,
      validateResponses: false,
      // This middleware checks the OpenAPI shape. requireActor verifies the JWT.
      validateSecurity: false,
    }),
  );

  const holds = deps.holds ?? new HoldsService(unconfiguredSlots);

  if (deps.auth) {
    app.post('/v1/auth/token', createTokenController(deps.auth));
  }

  if (deps.discovery) {
    app.get('/v1/practitioners', createPractitionerController(deps.discovery));
    app.get('/v1/availability', createAvailabilityController(deps.discovery));
  }

  const guard: RequestHandler = deps.tokens
    ? requireActor(deps.tokens)
    : (_req, _res, next) => {
        next(
          new DomainError('unauthorized', 'A valid bearer token is required.'),
        );
      };

  // The real hold rules arrive in a later issue. This route exists so the
  // validator is in front of the handler. The guard runs after OpenAPI
  // validation, so a bad body is still 400.
  app.post('/v1/holds', guard, deps.createHold ?? createHoldController(holds));

  app.use((_req, res) => {
    sendProblem(res, 404, 'not_found', 'Not found');
  });
  app.use(problemErrorHandler);
  return app;
}
