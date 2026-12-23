import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectTestDb, dropTestDb, registerUser, testApp } from './helpers/app.js';

const app = testApp();
type TestUser = Awaited<ReturnType<typeof registerUser>>;
let admin: TestUser;
let member: TestUser;
let outsider: TestUser;
let workspaceId: string;

beforeAll(async () => {
  await connectTestDb('workspaces');
  admin = await registerUser(app, 'Admin');
  member = await registerUser(app, 'Member');
  outsider = await registerUser(app, 'Outsider');

  const res = await admin.agent.post('/api/workspaces').send({ name: 'City Hospital' }).expect(201);
  workspaceId = res.body.workspace.id;
  await admin.agent
    .post(`/api/workspaces/${workspaceId}/members`)
    .send({ email: member.email })
    .expect(201);
});
afterAll(dropTestDb);

describe('reading workspaces', () => {
  it('needs a login', async () => {
    await request(app).get('/api/workspaces').expect(401);
    await request(app).get(`/api/workspaces/${workspaceId}`).expect(401);
  });

  it("lists only the user's own workspaces, with their role", async () => {
    const forAdmin = await admin.agent.get('/api/workspaces').expect(200);
    expect(forAdmin.body.workspaces).toEqual([
      { id: workspaceId, name: 'City Hospital', role: 'admin' },
    ]);
    const forMember = await member.agent.get('/api/workspaces').expect(200);
    expect(forMember.body.workspaces[0].role).toBe('member');
    const forOutsider = await outsider.agent.get('/api/workspaces').expect(200);
    expect(forOutsider.body.workspaces).toEqual([]);
  });

  it('shows members to a member, without password hashes', async () => {
    const res = await member.agent.get(`/api/workspaces/${workspaceId}`).expect(200);
    expect(res.body.members).toEqual([
      { id: admin.id, name: 'Admin', email: admin.email, role: 'admin', isOwner: true },
      { id: member.id, name: 'Member', email: member.email, role: 'member', isOwner: false },
    ]);
  });

  it('gives an outsider the same 404 as a workspace that does not exist', async () => {
    const real = await outsider.agent.get(`/api/workspaces/${workspaceId}`);
    const missing = await outsider.agent.get('/api/workspaces/aaaaaaaaaaaaaaaaaaaaaaaa');
    const malformed = await outsider.agent.get('/api/workspaces/not-an-id');
    expect([real.status, missing.status, malformed.status]).toEqual([404, 404, 404]);
    expect(real.body).toEqual(missing.body);
  });
});

describe('managing members', () => {
  const url = () => `/api/workspaces/${workspaceId}/members`;

  it('rejects members (403) and outsiders (404)', async () => {
    await member.agent.post(url()).send({ email: outsider.email }).expect(403);
    await member.agent.delete(`${url()}/${admin.id}`).expect(403);
    await outsider.agent.post(url()).send({ email: outsider.email }).expect(404);
    await outsider.agent.delete(`${url()}/${member.id}`).expect(404);
  });

  it('rejects unknown emails, duplicates and invalid roles', async () => {
    await admin.agent.post(url()).send({ email: 'ghost@example.com' }).expect(404);
    await admin.agent.post(url()).send({ email: member.email }).expect(409);
    await admin.agent.post(url()).send({ email: outsider.email, role: 'root' }).expect(400);
  });

  it('never removes the owner', async () => {
    await admin.agent.delete(`${url()}/${admin.id}`).expect(400);
  });

  it('removing a member takes away their access at once', async () => {
    const temp = await registerUser(app, 'Temp');
    await admin.agent.post(url()).send({ email: temp.email }).expect(201);
    await temp.agent.get(`/api/workspaces/${workspaceId}`).expect(200);
    await admin.agent.delete(`${url()}/${temp.id}`).expect(204);
    await temp.agent.get(`/api/workspaces/${workspaceId}`).expect(404);
    await admin.agent.delete(`${url()}/${temp.id}`).expect(404);
  });
});
