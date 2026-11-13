// Requests travel interface -> domain -> data. This folder turns HTTP into a domain call and a domain result back into HTTP.

import path from 'path';
import express, { type RequestHandler } from 'express';
import { middleware } from 'express-openapi-validator';
import { HoldsService } from '../domain/holds';
import type { SlotRepository } from '../domain/slotRepository';
import { createHoldController } from './holdsController';
import { problemErrorHandler, sendProblem } from './problem';

const unconfiguredSlots: SlotRepository = {
  async findByPractitionerAndStart() {
    return null;
  },
};

export type AppDependencies = {
  // Lets a test prove a rejected request never reaches the hold handler.
  createHold?: RequestHandler;
  holds?: HoldsService;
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
      // The auth issue verifies the JWT. Until then, bearer auth is declared
      // on the contract but not checked here, so a bad body is still a 400.
      validateSecurity: false,
    }),
  );

  const holds = deps.holds ?? new HoldsService(unconfiguredSlots);

  // The real hold rules arrive in a later issue. This route exists so the
  // validator is in front of the handler.
  app.post('/v1/holds', deps.createHold ?? createHoldController(holds));

  app.use((_req, res) => {
    sendProblem(res, 404, 'not_found', 'Not found');
  });
  app.use(problemErrorHandler);
  return app;
}
