import { Router } from 'express';

export interface HealthDeps {
  pingDb: () => Promise<boolean>;
  pingSearch: () => Promise<boolean>;
}

/**
 * GET /api/health
 * Reports the API itself plus its two dependencies (MongoDB and the search service).
 * Returns 200 when everything is OK, 503 when a dependency is down.
 */
export function healthRouter(deps: HealthDeps): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const [mongoOk, searchOk] = await Promise.all([deps.pingDb(), deps.pingSearch()]);
    const ok = mongoOk && searchOk;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      services: {
        api: 'ok',
        mongo: mongoOk ? 'ok' : 'down',
        search: searchOk ? 'ok' : 'down',
      },
    });
  });

  return router;
}
