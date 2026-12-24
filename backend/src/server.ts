import { env } from './config/env.js';
import { createApp } from './app.js';
import { connectDb, disconnectDb, pingDb } from './lib/db.js';
import { SearchClient } from './lib/searchClient.js';
import { createLlm } from './llm/index.js';
import { ChatService } from './services/chat.js';
import { DocumentService } from './services/documents.js';

async function main(): Promise<void> {
  const search = new SearchClient({ baseUrl: env.SEARCH_URL, internalKey: env.INTERNAL_API_KEY });

  const documents = new DocumentService(search);

  // Start even if Mongo is not up yet: /api/health will report it as down.
  connectDb(env.MONGO_URI)
    .then(() => documents.resume())
    .catch((err: unknown) => {
      console.error('MongoDB startup failed:', err);
    });

  const app = createApp({
    health: { pingDb, pingSearch: () => search.health() },
    auth: {
      jwtSecret: env.JWT_SECRET,
      cookieSecure: env.COOKIE_SECURE,
      authRateLimit: env.AUTH_RATE_LIMIT,
    },
    documents,
    chat: new ChatService(search, createLlm(env)),
    publicPage: {
      dailyLimit: env.PUBLIC_DAILY_LIMIT,
      dailyLimitPerIp: env.PUBLIC_DAILY_LIMIT_PER_IP,
    },
    search,
    trustProxyHops: env.TRUST_PROXY_HOPS,
  });
  const server = app.listen(env.PORT, () => {
    console.log(`DocCascade API listening on port ${env.PORT}`);
  });

  const shutdown = (): void => {
    server.close(() => {
      void disconnectDb().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
