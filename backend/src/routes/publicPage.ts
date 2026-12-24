import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { HttpError } from '../lib/errors.js';
import { QueryLogModel } from '../models/queryLog.js';
import { WorkspaceModel } from '../models/workspace.js';
import type { ChatService } from '../services/chat.js';
import { questionSchema, streamAnswer } from './chat.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PublicPageConfig {
  /** Questions per 24 hours from all public pages together. Protects the AI quota. */
  dailyLimit: number;
  /** Questions per 24 hours from one IP address, so one person cannot use them all. */
  dailyLimitPerIp: number;
}

const tokenSchema = z.string().regex(/^[\w-]{22}$/);
const askSchema = z.object({ question: questionSchema });

/** The workspace behind a public link. The same 404 for a wrong link and one turned off. */
async function findPublicWorkspace(token: unknown) {
  const parsed = tokenSchema.safeParse(token);
  const workspace = parsed.success
    ? await WorkspaceModel.findOne({ publicToken: parsed.data })
    : null;
  if (!workspace) throw new HttpError(404, 'This page does not exist or was turned off');
  return workspace;
}

/**
 * Routes under /public. **No login**: whoever has the link is a visitor of that workspace,
 * so they can ask questions and nothing else.
 */
export function publicPageRouter(chat: ChatService, config: PublicPageConfig): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: DAY_MS,
    limit: config.dailyLimitPerIp,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'You have reached the question limit for today. Please come back tomorrow.' },
  });

  router.get('/:token', async (req, res) => {
    const { name } = await findPublicWorkspace(req.params.token);
    res.json({ workspace: { name } });
  });

  router.post('/:token/chat', limiter, async (req, res) => {
    const workspace = await findPublicWorkspace(req.params.token);
    const { question } = askSchema.parse(req.body);
    const askedToday = await QueryLogModel.countDocuments({
      userId: null,
      createdAt: { $gte: new Date(Date.now() - DAY_MS) },
    });
    if (askedToday >= config.dailyLimit) {
      throw new HttpError(429, 'This page has reached its question limit for today.');
    }
    const input = { workspaceId: workspace._id, userId: null, question };
    await streamAnswer(res, chat, input, 'visitor');
  });

  return router;
}
