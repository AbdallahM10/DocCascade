import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChunkModel } from '../src/models/chunk.js';
import { ConversationModel } from '../src/models/conversation.js';
import { DocumentModel } from '../src/models/document.js';
import { MessageModel } from '../src/models/message.js';
import { QueryLogModel } from '../src/models/queryLog.js';
import { ChatService } from '../src/services/chat.js';
import {
  connectTestDb,
  dropTestDb,
  fakeLlm,
  noopSearch,
  registerUser,
  testApp,
} from './helpers/app.js';

const search = { ...noopSearch, search: vi.fn(noopSearch.search) };
const chat = new ChatService(search, fakeLlm('The clinic opens at nine [1].'));
const app = testApp({ chat });

type TestUser = Awaited<ReturnType<typeof registerUser>>;
let admin: TestUser;
let member: TestUser;
let workspaceUrl: string;
let documentId: string;

beforeAll(async () => {
  await connectTestDb('public');
  admin = await registerUser(app, 'Admin');
  member = await registerUser(app, 'Member');
  const res = await admin.agent.post('/api/workspaces').send({ name: 'Clinic' }).expect(201);
  const workspaceId = res.body.workspace.id as string;
  workspaceUrl = `/api/workspaces/${workspaceId}`;
  await admin.agent.post(`${workspaceUrl}/members`).send({ email: member.email }).expect(201);

  const document = await DocumentModel.create({
    workspaceId,
    uploadedBy: admin.id,
    fileName: 'hours.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1,
    status: 'ready',
  });
  documentId = document.id;
  const text = 'The clinic opens at nine.';
  await ChunkModel.create({
    _id: `${documentId}_0`,
    documentId,
    workspaceId,
    order: 0,
    text,
    page: 3,
    charStart: 0,
    charEnd: text.length,
  });
  const empty = await noopSearch.search({ workspaceId, query: '', topK: 5 });
  search.search.mockResolvedValue({
    ...empty,
    results: [{ chunkId: `${documentId}_0`, documentId, score: 1, rank: 1 }],
  });
});
afterAll(dropTestDb);

async function turnOn(): Promise<string> {
  const res = await admin.agent.put(`${workspaceUrl}/public-link`).expect(200);
  return res.body.publicToken as string;
}

const ask = (token: string, target = app) =>
  request(target).post(`/api/public/${token}/chat`).send({ question: 'When do you open?' });

describe('the public link', () => {
  it('is off at first, and only admins can see or change it', async () => {
    const before = await admin.agent.get(workspaceUrl).expect(200);
    expect(before.body.publicToken).toBeNull();
    await member.agent.put(`${workspaceUrl}/public-link`).expect(403);
    await member.agent.delete(`${workspaceUrl}/public-link`).expect(403);

    const token = await turnOn();
    expect(token).toMatch(/^[\w-]{22}$/);
    expect(await turnOn()).toBe(token);
    const forAdmin = await admin.agent.get(workspaceUrl).expect(200);
    expect(forAdmin.body.publicToken).toBe(token);
    const forMember = await member.agent.get(workspaceUrl).expect(200);
    expect(JSON.stringify(forMember.body)).not.toContain(token);
  });

  it('stops working when turned off, and a new one is made next time', async () => {
    const old = await turnOn();
    await admin.agent.delete(`${workspaceUrl}/public-link`).expect(204);
    await request(app).get(`/api/public/${old}`).expect(404);
    await ask(old).expect(404);
    expect(await turnOn()).not.toBe(old);
  });

  it('gives 404 for a wrong link, and never finds a workspace without one', async () => {
    await admin.agent.post('/api/workspaces').send({ name: 'No link' }).expect(201);
    for (const token of ['x'.repeat(22), 'undefined', 'null', '[$ne]']) {
      await request(app)
        .get(`/api/public/${encodeURIComponent(token)}`)
        .expect(404);
    }
  });
});

describe('asking without an account', () => {
  it('shows only the workspace name', async () => {
    const res = await request(app)
      .get(`/api/public/${await turnOn()}`)
      .expect(200);
    expect(res.body).toEqual({ workspace: { name: 'Clinic' } });
  });

  it('answers like for a visitor and saves no conversation', async () => {
    const res = await ask(await turnOn()).expect(200);
    expect(res.text).toContain('The clinic opens at nine');
    expect(res.text).toContain('"citations":[{"number":1,"fileName":"hours.pdf","page":3');
    expect(res.text).not.toContain(documentId);
    expect(await ConversationModel.countDocuments()).toBe(0);
    expect(await MessageModel.countDocuments()).toBe(0);
    expect(await QueryLogModel.countDocuments({ userId: null })).toBe(1);
  });

  it('gives no access to anything else', async () => {
    await request(app).get(workspaceUrl).expect(401);
    await request(app).get(`${workspaceUrl}/documents`).expect(401);
    await request(app).get(`/api/documents/${documentId}/file`).expect(401);
  });
});

describe('limits', () => {
  it('stops one address that asks too much', async () => {
    const token = await turnOn();
    const strict = testApp({ chat, publicPage: { dailyLimit: 1000, dailyLimitPerIp: 1 } });
    await ask(token, strict).expect(200);
    const res = await ask(token, strict).expect(429);
    expect(res.body.error).toContain('limit for today');
  });

  it('stops everybody at the daily limit, but not the team', async () => {
    const token = await turnOn();
    const used = await QueryLogModel.countDocuments({ userId: null });
    const strict = testApp({ chat, publicPage: { dailyLimit: used + 1, dailyLimitPerIp: 1000 } });
    await ask(token, strict).expect(200);
    await ask(token, strict).expect(429);
    await member.agent.post(`${workspaceUrl}/chat`).send({ question: 'Open?' }).expect(200);
  });
});
