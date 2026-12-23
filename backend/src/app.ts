import express, { type Express, type ErrorRequestHandler } from 'express';
import { healthRouter, type HealthDeps } from './routes/health.js';

export interface AppDeps {
  health: HealthDeps;
}

/**
 * Builds the Express app. Dependencies are passed in so tests can
 * swap the database and search service for fakes.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/health', healthRouter(deps.health));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  };
  app.use(errorHandler);

  return app;
}
