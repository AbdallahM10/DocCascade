import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { SearchService } from '../lib/searchClient.js';
import { currentUser } from '../middleware/auth.js';
import { requireMember, workspaceAccess } from '../middleware/workspaceAccess.js';
import { searchWorkspace } from '../services/search.js';

const searchSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'Type a question')
    .max(1000, 'The question must be 1000 characters or fewer'),
});

/** POST /workspaces/:id/search. Mounted after `requireAuth`. */
export function searchRouter(search: SearchService): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    keyGenerator: (req) => currentUser(req).id,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many questions. Please wait a minute.' },
  });

  router.post('/:id/search', limiter, requireMember, async (req, res) => {
    const { query } = searchSchema.parse(req.body);
    res.json(await searchWorkspace(search, workspaceAccess(req).workspaceId, query));
  });

  return router;
}
