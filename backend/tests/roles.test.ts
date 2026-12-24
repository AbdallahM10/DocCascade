import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndexRequest } from '../src/lib/searchClient.js';
import { ChunkModel } from '../src/models/chunk.js';
import { DocumentModel } from '../src/models/document.js';
import { ChatService } from '../src/services/chat.js';
import { DocumentService } from '../src/services/documents.js';
import {
  connectTestDb,
  dropTestDb,
  fakeLlm,
  noopSearch,
  registerUser,
  testApp,
} from './helpers/app.js';

const TEXT = 'Visits end at eight in the evening.';
const search = {
  ...noopSearch,
  search: vi.fn(noopSearch.search),
  deleteDocument: vi.fn(async () => {}),
  indexDocument: vi.fn(async ({ documentId }: IndexRequest) => ({
    pageCount: 1,
    chunks: [
      {
        chunkId: `${documentId}_0`,
        order: 0,
        text: TEXT,
        page: 1,
        paragraph: null,
        charStart: 0,
        charEnd: TEXT.length,
        heading: null,
      },
    ],
  })),
};
const app = testApp({
  documents: new DocumentService(search),
  chat: new ChatService(search, fakeLlm('Visits end at eight in the evening [1].')),
});
const PDF = Buffer.from('%PDF-1.7 test file');

type TestUser = Awaited<ReturnType<typeof registerUser>>;
let admin: TestUser;
let member: TestUser;
let colleague: TestUser;
let visitor: TestUser;
let workspaceUrl: string;
let url: string;

beforeAll(async () => {
  await connectTestDb('roles');
  admin = await registerUser(app, 'Admin');
  member = await registerUser(app, 'Member');
  colleague = await registerUser(app, 'Colleague');
  visitor = await registerUser(app, 'Visitor');
  const res = await admin.agent.post('/api/workspaces').send({ name: 'Hospital' }).expect(201);
  workspaceUrl = `/api/workspaces/${res.body.workspace.id}`;
  url = `${workspaceUrl}/documents`;
  const people = [
    { email: member.email, role: 'member' },
    { email: colleague.email, role: 'member' },
    { email: visitor.email, role: 'visitor' },
  ];
  for (const person of people) {
    await admin.agent.post(`${workspaceUrl}/members`).send(person).expect(201);
  }
});
afterAll(dropTestDb);
beforeEach(() => vi.clearAllMocks());

async function uploadBy(user: TestUser) {
  const res = await user.agent.post(url).attach('file', PDF, 'rules.pdf').expect(202);
  return res.body.document as { id: string; status: string };
}

async function listed(user: TestUser, id: string) {
  const res = await user.agent.get(url).expect(200);
  return res.body.documents.find((d: { id: string }) => d.id === id);
}

const waitUntilReady = (id: string) =>
  vi.waitFor(async () => expect((await listed(admin, id)).status).toBe('ready'));

async function readyDocumentBy(user: TestUser) {
  const { id, status } = await uploadBy(user);
  if (status === 'pending') await admin.agent.post(`${url}/${id}/approve`).expect(204);
  await waitUntilReady(id);
  return id;
}

describe('approving documents', () => {
  it("indexes an admin's document at once, but a member's only after approval", async () => {
    expect((await uploadBy(admin)).status).toBe('processing');
    await vi.waitFor(() => expect(search.indexDocument).toHaveBeenCalledTimes(1));

    const { id, status } = await uploadBy(member);
    expect(status).toBe('pending');
    await new DocumentService(search).resume(); // a restart must not approve it
    expect(search.indexDocument).toHaveBeenCalledTimes(1);
    expect(await ChunkModel.countDocuments({ documentId: id })).toBe(0);

    await admin.agent.post(`${url}/${id}/approve`).expect(204);
    await waitUntilReady(id);
    expect(await ChunkModel.countDocuments({ documentId: id })).toBe(1);
    await admin.agent.post(`${url}/${id}/approve`).expect(409);
  });

  it('lets only admins approve', async () => {
    const { id } = await uploadBy(member);
    await member.agent.post(`${url}/${id}/approve`).expect(403);
    await visitor.agent.post(`${url}/${id}/approve`).expect(403);
    expect((await DocumentModel.findById(id))?.status).toBe('pending');
  });

  it('shows a pending document only to its uploader and the admins', async () => {
    const { id } = await uploadBy(member);
    expect(await listed(admin, id)).toMatchObject({ uploadedBy: 'Member', status: 'pending' });
    expect(await listed(member, id)).toMatchObject({ status: 'pending' });
    expect(await listed(colleague, id)).toBeUndefined();
    await admin.agent.get(`/api/documents/${id}/file`).expect(200);
    await member.agent.get(`/api/documents/${id}/file`).expect(200);
    await colleague.agent.get(`/api/documents/${id}/file`).expect(404);
  });

  it('removes a refused document without touching the index', async () => {
    const { id } = await uploadBy(member);
    await admin.agent.delete(`${url}/${id}`).expect(204);
    expect(await DocumentModel.countDocuments({ _id: id })).toBe(0);
    expect(search.deleteDocument).not.toHaveBeenCalled();
  });
});

describe('deleting documents', () => {
  it('lets members delete only their own, and admins any', async () => {
    const own = await readyDocumentBy(member);
    const other = await readyDocumentBy(colleague);
    const fromAdmin = await readyDocumentBy(admin);
    expect((await listed(member, own)).canDelete).toBe(true);
    expect((await listed(member, other)).canDelete).toBe(false);

    await member.agent.delete(`${url}/${other}`).expect(403);
    await member.agent.delete(`${url}/${fromAdmin}`).expect(403);
    await member.agent.delete(`${url}/${own}`).expect(204);
    await admin.agent.delete(`${url}/${other}`).expect(204);
  });
});

describe('visitors', () => {
  it('cannot see, add or delete documents, or see the statistics', async () => {
    const id = await readyDocumentBy(admin);
    await visitor.agent.get(url).expect(403);
    await visitor.agent.post(url).attach('file', PDF, 'x.pdf').expect(403);
    await visitor.agent.delete(`${url}/${id}`).expect(403);
    await visitor.agent.get(`${workspaceUrl}/stats`).expect(403);
    await visitor.agent.get(`/api/documents/${id}/file`).expect(404);
    await visitor.agent.get(`/api/documents/${id}/passages/${id}_0`).expect(404);
  });

  it('cannot see or manage the people of the workspace', async () => {
    const res = await visitor.agent.get(workspaceUrl).expect(200);
    expect(res.body).toMatchObject({ workspace: { role: 'visitor' }, members: [] });
    await visitor.agent.post(`${workspaceUrl}/members`).send({ email: 'a@b.co' }).expect(403);
    await visitor.agent.delete(`${workspaceUrl}/members/${member.id}`).expect(403);
  });

  it('get an answer with the name and page of its source, but no way to open it', async () => {
    const id = await readyDocumentBy(admin);
    const found = await noopSearch.search({ workspaceId: '', query: '', topK: 5 });
    search.search.mockResolvedValue({
      ...found,
      results: [{ chunkId: `${id}_0`, documentId: id, score: 1, rank: 1 }],
    });
    const question = { question: 'When do visits end?' };
    const res = await visitor.agent.post(`${workspaceUrl}/chat`).send(question).expect(200);
    expect(res.text).toContain('Visits end at eight');
    expect(res.text).not.toContain(id);

    const list = await visitor.agent.get(`${workspaceUrl}/conversations`).expect(200);
    const saved = `/api/conversations/${list.body.conversations[0].id}/messages`;
    const { body } = await visitor.agent.get(saved).expect(200);
    expect(body.messages[1].citations).toEqual([
      { number: 1, fileName: 'rules.pdf', page: 1, heading: null },
    ]);

    // The same question from a member keeps the link to the source.
    const forMember = await member.agent.post(`${workspaceUrl}/chat`).send(question).expect(200);
    expect(forMember.text).toContain(`"documentId":"${id}"`);
  });
});
