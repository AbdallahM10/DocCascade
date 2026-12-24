import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../src/lib/searchClient.js';
import { LlmError, type LlmProvider } from '../src/llm/provider.js';
import { ChunkModel } from '../src/models/chunk.js';
import { DocumentModel } from '../src/models/document.js';
import { MembershipModel } from '../src/models/membership.js';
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
const generateStream = vi.fn<LlmProvider['generateStream']>();
const app = testApp({ chat: new ChatService(search, { generateStream }) });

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
  await connectTestDb('chat');
  member = await registerUser(app, 'Member');
  outsider = await registerUser(app, 'Outsider');
  workspaceId = await createWorkspace(member);
  otherWorkspaceId = await createWorkspace(outsider);
  url = `/api/workspaces/${workspaceId}/chat`;
});
afterAll(dropTestDb);
beforeEach(() => {
  search.search.mockReset().mockImplementation(noopSearch.search);
  generateStream.mockReset().mockImplementation(fakeLlm('Hello.').generateStream);
});

interface Event {
  event: string;
  data: Record<string, unknown>;
}

/** Asks a question and returns the events of the stream. */
async function ask(user: TestUser, body: object): Promise<Event[]> {
  const res = await user.agent.post(url).send(body).expect(200);
  expect(res.headers['content-type']).toContain('text/event-stream');
  return res.text
    .trim()
    .split('\n\n')
    .map((block) => {
      const [event = '', data = ''] = block.split('\n');
      return { event: event.replace('event: ', ''), data: JSON.parse(data.replace('data: ', '')) };
    });
}

const last = (events: Event[]) => events[events.length - 1]!;

describe('asking a question', () => {
  it('streams sources, tokens and a cited answer, then saves everything', async () => {
    const ids = await addDocument(workspaceId, 'guide.pdf', [
      'Wash hands.',
      'Doctors decide. Stop penicillin at once and call the physician. Lunch is at noon.',
    ]);
    search.search.mockResolvedValueOnce(found([ids[1]!, ids[0]!]));
    generateStream.mockImplementationOnce(
      fakeLlm('Stop penicillin and call the physician [1].').generateStream,
    );

    const events = await ask(member, { question: '  Penicillin allergy? ' });
    expect(events[0]).toMatchObject({
      event: 'sources',
      data: {
        route: 'EARLY_EXIT',
        sources: [
          { number: 1, fileName: 'guide.pdf', page: 2 },
          { number: 2, fileName: 'guide.pdf', page: 1 },
        ],
      },
    });
    const tokens = events.filter((e) => e.event === 'token').map((e) => e.data.text);
    expect(tokens.length).toBeGreaterThan(1);
    expect(tokens.join('')).toBe('Stop penicillin and call the physician [1].');

    const { event, data } = last(events);
    expect(event).toBe('done');
    const messages = data.messages as { role: string; content: string; citations: unknown[] }[];
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]).toMatchObject({ route: 'EARLY_EXIT', searchMs: 0.4 });
    expect(messages[1]?.citations).toEqual([
      expect.objectContaining({
        number: 1,
        chunkId: ids[1],
        page: 2,
        snippet: 'Stop penicillin at once and call the physician.',
      }),
    ]);

    const prompt = generateStream.mock.calls[0]?.[0] ?? [];
    expect(prompt[1]?.content).toContain('[1] guide.pdf, page 2');
    expect(prompt[1]?.content).toContain('Question: Penicillin allergy?');

    const log = await QueryLogModel.findOne({ workspaceId, query: 'Penicillin allergy?' }).lean();
    expect(log).toMatchObject({ route: 'EARLY_EXIT', topChunkIds: [ids[1], ids[0]] });
    expect(log?.timings.llmMs).toEqual(expect.any(Number));

    const saved = await member.agent
      .get(`/api/conversations/${String(data.conversationId)}/messages`)
      .expect(200);
    expect(saved.body.messages).toEqual(JSON.parse(JSON.stringify(messages)));
  });

  it('continues a conversation', async () => {
    const first = last(await ask(member, { question: 'One?' }));
    const conversationId = first.data.conversationId as string;
    const second = last(await ask(member, { question: 'Two?', conversationId }));
    expect(second.data.conversationId).toBe(conversationId);
    const res = await member.agent.get(`/api/conversations/${conversationId}/messages`);
    expect(res.body.messages.map((m: { content: string }) => m.content)).toEqual([
      'One?',
      "I couldn't find this in your documents.",
      'Two?',
      "I couldn't find this in your documents.",
    ]);
  });

  it('does not ask the model when no passage was found', async () => {
    const events = await ask(member, { question: 'Anything?' });
    expect(generateStream).not.toHaveBeenCalled();
    expect(last(events).data.messages).toMatchObject([
      {},
      { content: "I couldn't find this in your documents.", citations: [] },
    ]);
  });

  it("never sends another workspace's text to the model", async () => {
    const secret = await addDocument(otherWorkspaceId, 'secret.pdf', ['Secret.']);
    search.search.mockResolvedValueOnce(found(secret));
    const events = await ask(member, { question: 'secret?' });
    expect(events[0]?.data.sources).toEqual([]);
    expect(generateStream).not.toHaveBeenCalled();
  });
});

describe('when something fails', () => {
  async function askWithFailingModel(error: Error) {
    const ids = await addDocument(workspaceId, 'guide.pdf', ['Text.']);
    search.search.mockResolvedValueOnce(found(ids));
    generateStream.mockImplementationOnce(async function* () {
      yield 'Half an ans';
      throw error;
    });
    return ask(member, { question: 'Will this fail?' });
  }

  it('sends the reason as an event and saves nothing', async () => {
    const events = await askWithFailingModel(new LlmError('The AI service is busy.'));
    expect(last(events)).toEqual({ event: 'error', data: { error: 'The AI service is busy.' } });
    const list = await member.agent.get(`/api/workspaces/${workspaceId}/conversations`);
    const titles = list.body.conversations.map((c: { title: string }) => c.title);
    expect(titles).not.toContain('Will this fail?');
  });

  it('hides internal errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const events = await askWithFailingModel(new Error('secret stack detail'));
    log.mockRestore();
    expect(last(events).event).toBe('error');
    expect(JSON.stringify(events)).not.toContain('secret stack detail');
  });

  it('answers 503 when the search service is down', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    search.search.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await member.agent.post(url).send({ question: 'x' }).expect(503);
    log.mockRestore();
    expect(res.body.error).toContain('not available');
  });
});

describe('access and input', () => {
  it('rejects outsiders, empty and too long questions', async () => {
    await outsider.agent.post(url).send({ question: 'x' }).expect(404);
    await member.agent.post(url).send({ question: '   ' }).expect(400);
    const long = 'x'.repeat(1001);
    await member.agent.post(url).send({ question: long }).expect(400);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('keeps conversations private, even from other members and after leaving', async () => {
    const colleague = await registerUser(app, 'Colleague');
    const membership = { workspaceId, userId: colleague.id };
    await MembershipModel.create({ ...membership, role: 'member' });
    const mine = last(await ask(member, { question: 'Private?' })).data.conversationId as string;

    await colleague.agent.get(`/api/conversations/${mine}/messages`).expect(404);
    const reuse = { question: 'x', conversationId: mine };
    await colleague.agent.post(url).send(reuse).expect(404);
    const list = await colleague.agent.get(`/api/workspaces/${workspaceId}/conversations`);
    expect(list.body.conversations).toEqual([]);

    const theirs = last(await ask(colleague, { question: 'Mine?' })).data.conversationId as string;
    await colleague.agent.get(`/api/conversations/${theirs}/messages`).expect(200);
    await MembershipModel.deleteOne(membership);
    await colleague.agent.get(`/api/conversations/${theirs}/messages`).expect(404);
  });
});
