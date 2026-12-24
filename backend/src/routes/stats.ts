import { Router } from 'express';
import { HttpError } from '../lib/errors.js';
import type { SearchService } from '../lib/searchClient.js';
import { currentUser } from '../middleware/auth.js';
import { requireMember, workspaceAccess } from '../middleware/workspaceAccess.js';
import { workspaceStats } from '../services/stats.js';

/** GET /workspaces/:id/stats: how the search behaves on the team's own documents. */
export function workspaceStatsRouter(): Router {
  const router = Router();
  router.get('/:id/stats', requireMember, async (req, res) => {
    res.json(await workspaceStats(workspaceAccess(req).workspaceId, currentUser(req).id));
  });
  return router;
}

/** GET /evaluation: the comparison of search methods on the public sample documents. */
export function evaluationRouter(search: SearchService): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    try {
      res.json(await search.evaluation());
    } catch (err) {
      console.error('Loading the evaluation failed:', err);
      throw new HttpError(503, 'The evaluation results are not available right now.');
    }
  });
  return router;
}
