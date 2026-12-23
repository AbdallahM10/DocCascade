import mongoose from 'mongoose';
import request from 'supertest';
import { createApp, type AppDeps } from '../../src/app.js';
import { MembershipModel } from '../../src/models/membership.js';
import { UserModel } from '../../src/models/user.js';

export const TEST_SECRET = 'test-secret-that-is-at-least-32-chars-long';

export function testApp(overrides: Partial<AppDeps> = {}) {
  return createApp({
    health: { pingDb: async () => true, pingSearch: async () => true },
    auth: { jwtSecret: TEST_SECRET, cookieSecure: false, authRateLimit: 1000 },
    trustProxyHops: 0,
    ...overrides,
  });
}

/** Connects to a throwaway database on the real MongoDB (start it: `docker compose up -d mongo`). */
export async function connectTestDb(name: string): Promise<void> {
  const uri = process.env.MONGO_TEST_URI ?? 'mongodb://127.0.0.1:27018';
  await mongoose.connect(uri, {
    dbName: `docmind_test_${name}_${process.pid}`,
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
