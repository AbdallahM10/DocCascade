import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Evaluation } from '../src/lib/searchClient.js';
import { QueryLogModel } from '../src/models/queryLog.js';
import { MembershipModel } from '../src/models/membership.js';
import { connectTestDb, dropTestDb, noopSearch, registerUser, testApp } from './helpers/app.js';

const evaluation = vi.fn<() => Promise<Evaluation>>();
const app = testApp({ search: { ...noopSearch, evaluation } });

type TestUser = Awaited<ReturnType<typeof registerUser>>;
let member: TestUser;
let colleague: TestUser;
let outsider: TestUser;
let workspaceId: string;
let url: string;

async function log(user: TestUser, ms: number, overrides: object = {}) {
  const route = ms < 1 ? 'EARLY_EXIT' : 'ESCALATE';
  await QueryLogModel.create({
    workspaceId,
    userId: user.id,
    query: `${user.email} ${ms}`,
    route,
    routerTelemetry: { s1: 1, s2: 1, gap: 0, maxIdf: 1, coverage: 1, decision: 'x' },
    timings: { loadMs: 0, bm25Ms: ms, totalSearchMs: ms, llmMs: 800 },
    topChunkIds: [],
    ...overrides,
  });
}

beforeAll(async () => {
  await connectTestDb('stats');
  member = await registerUser(app, 'Member');
  colleague = await registerUser(app, 'Colleague');
  outsider = await registerUser(app, 'Outsider');
  const res = await member.agent.post('/api/workspaces').send({ name: 'Clinic' }).expect(201);
  workspaceId = res.body.workspace.id;
  url = `/api/workspaces/${workspaceId}/stats`;
  await MembershipModel.create({ workspaceId, userId: colleague.id, role: 'member' });
});
afterAll(dropTestDb);

describe('GET /workspaces/:id/stats', () => {
  it('is empty before the first question', async () => {
    const res = await member.agent.get(url).expect(200);
    expect(res.body).toEqual({ total: 0, routes: [], llmMedianMs: null, saved: null, recent: [] });
  });

  it('counts the whole team, but lists only the own questions', async () => {
    await log(member, 0.5);
    await log(member, 20);
    await log(colleague, 30);
    await log(colleague, 40);
    await log(member, 0, { routerTelemetry: null, query: 'no documents yet' });

    const { body } = await member.agent.get(url).expect(200);
    expect(body.total).toBe(4);
    expect(body.routes).toEqual([
      { route: 'EARLY_EXIT', count: 1, meanMs: 0.5, medianMs: 0.5, p90Ms: 0.5 },
      { route: 'ESCALATE', count: 3, meanMs: 30, medianMs: 30, p90Ms: 40 },
    ]);
    expect(body.llmMedianMs).toBe(800);
    // One question took 0.5 ms and not about 30 ms, out of 4 × 30 ms.
    expect(body.saved.share).toBeCloseTo(29.5 / 120);
    expect(body.recent.map((r: { query: string }) => r.query)).toEqual([
      'member@example.com 20',
      'member@example.com 0.5',
    ]);
  });

  it('is hidden from outsiders', async () => {
    await outsider.agent.get(url).expect(404);
  });
});

describe('GET /evaluation', () => {
  it('passes the results on, and explains when they are missing', async () => {
    const report = { documents: 6 } as Evaluation;
    evaluation.mockResolvedValueOnce(report);
    const res = await member.agent.get('/api/evaluation').expect(200);
    expect(res.body).toEqual(report);

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    evaluation.mockRejectedValueOnce(new Error('down'));
    await member.agent.get('/api/evaluation').expect(503);
    error.mockRestore();
  });
});
