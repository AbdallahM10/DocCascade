import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import type { SearchService } from './lib/searchClient.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter, type AuthConfig } from './routes/auth.js';
import { conversationsRouter, workspaceChatRouter } from './routes/chat.js';
import { documentFilesRouter, workspaceDocumentsRouter } from './routes/documents.js';
import { healthRouter, type HealthDeps } from './routes/health.js';
import { publicPageRouter, type PublicPageConfig } from './routes/publicPage.js';
import { evaluationRouter, workspaceStatsRouter } from './routes/stats.js';
import { workspacesRouter } from './routes/workspaces.js';
import type { ChatService } from './services/chat.js';
import type { DocumentService } from './services/documents.js';

export interface AppDeps {
  health: HealthDeps;
  auth: AuthConfig;
  documents: DocumentService;
  chat: ChatService;
  publicPage: PublicPageConfig;
  search: SearchService;
  /** How many reverse proxies (nginx) sit in front. Needed to rate-limit by the real client IP. */
  trustProxyHops: number;
}

/**
 * Builds the Express app. Settings and dependencies are passed in, so tests can
 * use their own (fake health checks, a test secret, a different rate limit).
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.trustProxyHops);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api/health', healthRouter(deps.health));
  app.use('/api/auth', authRouter(deps.auth));
  app.use('/api/public', publicPageRouter(deps.chat, deps.publicPage));
  app.use(
    '/api/workspaces',
    requireAuth(deps.auth),
    workspacesRouter(),
    workspaceDocumentsRouter(deps.documents),
    workspaceChatRouter(deps.chat),
    workspaceStatsRouter(),
  );
  app.use('/api/documents', requireAuth(deps.auth), documentFilesRouter());
  app.use('/api/conversations', requireAuth(deps.auth), conversationsRouter());
  app.use('/api/evaluation', requireAuth(deps.auth), evaluationRouter(deps.search));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use(errorHandler);

  return app;
}
