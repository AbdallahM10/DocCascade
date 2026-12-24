import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../src/lib/searchClient.js';
import { ChunkModel } from '../src/models/chunk.js';
import { DocumentModel } from '../src/models/document.js';
import { QueryLogModel } from '../src/models/queryLog.js';
import { connectTestDb, dropTestDb, noopSearch, registerUser, testApp } from './helpers/app.js';

const search = { ...noopSearch, search: vi.fn(noopSearch.search) };
const app = testApp({ search });

type TestUser = Awaited<ReturnType<typeof registerUser>>;
let member: TestUser;
let outsider: TestUser;
let workspaceId: string;
let otherWorkspaceId: string;
let url: string;

async function createWorkspace(user: TestUser): Promise<string> {
  const res = await user.agent.post('/api/workspaces').send({ name: 'Team' }).expect(201);
  return res.body.workspace.id as string;
}

/** Stores a ready document with one chunk per text. Returns the chunk ids. */
async function addDocument(workspace: string, fileName: string, texts: string[]) {
  const document = await DocumentModel.create({
    workspaceId: workspace,
    uploadedBy: new mongoose.Types.ObjectId(),
    fileName,
    mimeType: 'application/pdf',
    sizeBytes: 1,
    status: 'ready',
  });
  const ids = texts.map((_, order) => `${document.id}_${order}`);
  await ChunkModel.insertMany(
    texts.map((text, order) => ({
      _id: ids[order],
      documentId: document._id,
      workspaceId: workspace,
      order,
      text,
      page: order + 1,
      charStart: 0,
      charEnd: text.length,
    })),
  );
  return ids;
}

function found(chunkIds: string[]): SearchResult {
  return {
    route: 'EARLY_EXIT',
    telemetry: {
      s1: 9,
      s2: 2,
      gap: 7,
      maxIdf: 4,
      coverage: 1,
      decision: 'early_exit_clear_winner',
    },
    timings: {
      loadMs: 3,
      bm25Ms: 0.4,
      denseMs: null,
      spladeMs: null,
      fusionMs: null,
      totalSearchMs: 0.4,
    },
    results: chunkIds.map((chunkId, i) => ({
      chunkId,
      documentId: chunkId.split('_')[0] ?? '',
      score: 9 - i,
      rank: i + 1,
    })),
  };
}

beforeAll(async () => {
  await connectTestDb('search');
  member = await registerUser(app, 'Member');
  outsider = await registerUser(app, 'Outsider');
  workspaceId = await createWorkspace(member);
  otherWorkspaceId = await createWorkspace(outsider);
  url = `/api/workspaces/${workspaceId}/search`;
});
afterAll(dropTestDb);
beforeEach(() => search.search.mockReset().mockImplementation(noopSearch.search));

describe('POST /workspaces/:id/search', () => {
  it('returns passages in ranking order with file name and page, and logs the query', async () => {
    const ids = await addDocument(workspaceId, 'guide.pdf', ['Wash hands.', 'Stop penicillin.']);
    search.search.mockResolvedValueOnce(found([ids[1]!, ids[0]!]));

    const res = await member.agent.post(url).send({ query: '  penicillin? ' }).expect(200);
    expect(search.search).toHaveBeenCalledWith({ workspaceId, query: 'penicillin?', topK: 5 });
    expect(res.body).toMatchObject({ route: 'EARLY_EXIT', searchMs: 0.4 });
    expect(res.body.passages).toEqual([
      expect.objectContaining({ fileName: 'guide.pdf', page: 2, text: 'Stop penicillin.' }),
      expect.objectContaining({ fileName: 'guide.pdf', page: 1, text: 'Wash hands.' }),
    ]);

    const log = await QueryLogModel.findOne({ workspaceId, query: 'penicillin?' }).lean();
    expect(log).toMatchObject({
      route: 'EARLY_EXIT',
      routerTelemetry: { s1: 9, coverage: 1, decision: 'early_exit_clear_winner' },
      timings: { bm25Ms: 0.4, denseMs: null, totalSearchMs: 0.4, llmMs: null },
      topChunkIds: [ids[1], ids[0]],
    });
  });

  it("never returns another workspace's text, even if the search service does", async () => {
    const secret = await addDocument(otherWorkspaceId, 'secret.pdf', ['Secret.']);
    search.search.mockResolvedValueOnce(found(secret));
    const res = await member.agent.post(url).send({ query: 'secret' }).expect(200);
    expect(res.body.passages).toEqual([]);
  });

  it('answers when the workspace has no documents', async () => {
    const res = await member.agent.post(url).send({ query: 'anything' }).expect(200);
    expect(res.body.passages).toEqual([]);
  });

  it('checks access and input', async () => {
    await outsider.agent.post(url).send({ query: 'x' }).expect(404);
    await member.agent.post(url).send({ query: '   ' }).expect(400);
    await member.agent
      .post(url)
      .send({ query: 'x'.repeat(1001) })
      .expect(400);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('gives a clear message when the search service is down', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    search.search.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await member.agent.post(url).send({ query: 'x' }).expect(503);
    log.mockRestore();
    expect(res.body.error).toContain('not available');
  });
});
