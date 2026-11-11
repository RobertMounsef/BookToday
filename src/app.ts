import path from 'path';
import express, { type RequestHandler } from 'express';
import { middleware } from 'express-openapi-validator';
import { problemErrorHandler, sendProblem } from './problem';

export type AppDependencies = {
  // Lets a test prove a rejected request never reaches the hold handler.
  createHold?: RequestHandler;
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

  // The real hold rules arrive in a later issue. This route exists so the
  // validator is in front of the handler.
  app.post(
    '/v1/holds',
    deps.createHold ??
      ((_req, _res, next) => {
        next(new Error('POST /v1/holds is not implemented yet'));
      }),
  );

  app.use((_req, res) => {
    sendProblem(res, 404, 'not_found', 'Not found');
  });
  app.use(problemErrorHandler);
  return app;
}
