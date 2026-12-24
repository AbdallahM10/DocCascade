import mongoose from 'mongoose';
import request from 'supertest';
import { createApp, type AppDeps } from '../../src/app.js';
import type { SearchService } from '../../src/lib/searchClient.js';
import { MembershipModel } from '../../src/models/membership.js';
import { UserModel } from '../../src/models/user.js';
import type { LlmProvider } from '../../src/llm/provider.js';
import { ChatService } from '../../src/services/chat.js';
import { DocumentService } from '../../src/services/documents.js';

export const TEST_SECRET = 'test-secret-that-is-at-least-32-chars-long';

/** A search service that accepts every document and returns no chunks. */
export const noopSearch: SearchService = {
  indexDocument: async () => ({ pageCount: 1, chunks: [] }),
  deleteDocument: async () => {},
  search: async () => ({
    route: 'ESCALATE',
    telemetry: null,
    timings: {
      loadMs: 0,
      bm25Ms: 0,
      denseMs: null,
      spladeMs: null,
      fusionMs: null,
      totalSearchMs: 0,
    },
    results: [],
  }),
  evaluation: async () => {
    throw new Error('Not used in this test');
  },
};

/** A model that always gives the same answer, split into small tokens. */
export function fakeLlm(answer: string): LlmProvider {
  return {
    async *generateStream() {
      for (const token of answer.match(/.{1,5}/gs) ?? []) yield token;
    },
  };
}

export function testApp(overrides: Partial<AppDeps> = {}) {
  return createApp({
    health: { pingDb: async () => true, pingSearch: async () => true },
    auth: { jwtSecret: TEST_SECRET, cookieSecure: false, authRateLimit: 1000 },
    documents: new DocumentService(noopSearch),
    chat: new ChatService(noopSearch, fakeLlm('Hello.')),
    publicPage: { dailyLimit: 1000, dailyLimitPerIp: 1000 },
    search: noopSearch,
    trustProxyHops: 0,
    ...overrides,
  });
}

/** Connects to a throwaway database on the real MongoDB (start it: `docker compose up -d mongo`). */
export async function connectTestDb(name: string): Promise<void> {
  const uri = process.env.MONGO_TEST_URI ?? 'mongodb://127.0.0.1:27018';
  await mongoose.connect(uri, {
    dbName: `doccascade_test_${name}_${process.pid}`,
    serverSelectionTimeoutMS: 5000,
  });
  // Wait for the unique indexes: the duplicate checks depend on them.
  await Promise.all([UserModel.init(), MembershipModel.init()]);
}

export async function dropTestDb(): Promise<void> {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

/** Registers a user and returns an agent that keeps the login cookie, like a browser. */
export async function registerUser(app: ReturnType<typeof testApp>, name: string) {
  const agent = request.agent(app);
  const email = `${name.toLowerCase()}@example.com`;
  const res = await agent
    .post('/api/auth/register')
    .send({ name, email, password: 'correct-horse' })
    .expect(201);
  return { agent, email, id: res.body.user.id as string };
}
