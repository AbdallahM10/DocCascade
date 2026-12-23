import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/lib/session.js';
import { UserModel } from '../src/models/user.js';
import { connectTestDb, dropTestDb, registerUser, TEST_SECRET, testApp } from './helpers/app.js';

const app = testApp();

beforeAll(() => connectTestDb('auth'));
afterAll(dropTestDb);

describe('register', () => {
  it('creates the user, sets an httpOnly cookie and never returns the hash', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Nour', email: ' Nour@Example.com ', password: 'correct-horse' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      user: { id: expect.any(String), name: 'Nour', email: 'nour@example.com' },
    });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');

    const stored = await UserModel.findOne({ email: 'nour@example.com' }).select('+passwordHash');
    expect(stored?.passwordHash).toMatch(/^\$2b\$12\$/);
  });

  it('rejects an email that is already used, ignoring case', async () => {
    await registerUser(app, 'Dup');
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Other', email: 'DUP@example.com', password: 'correct-horse' });
    expect(res.status).toBe(409);
  });

  it('returns one message per invalid field', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: '', email: 'nope', password: 'short' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields).sort()).toEqual(['email', 'name', 'password']);
  });

  it('rejects passwords longer than the 72 bytes bcrypt can use', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Long', email: 'long@example.com', password: 'é'.repeat(40) });
    expect(res.status).toBe(400);
  });
});

describe('login and session', () => {
  it('logs in, reads /me, then logs out', async () => {
    const { email } = await registerUser(app, 'Sami');
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password: 'correct-horse' }).expect(200);
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.email).toBe(email);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const { email } = await registerUser(app, 'Rana');
    const wrong = await request(app).post('/api/auth/login').send({ email, password: 'wrong' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ghost@example.com', password: 'wrong' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('rejects a query object in place of the password (NoSQL injection)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
  });

  it('rejects forged and expired tokens', async () => {
    const { id } = await registerUser(app, 'Token');
    const forged = jwt.sign({}, 'another-secret-another-secret-another', { subject: id });
    const expired = jwt.sign({}, TEST_SECRET, { subject: id, expiresIn: -10 });
    for (const token of [forged, expired, 'garbage']) {
      await request(app)
        .get('/api/auth/me')
        .set('Cookie', `${SESSION_COOKIE}=${token}`)
        .expect(401);
    }
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
  });

  it('blocks repeated attempts with 429', async () => {
    const limited = testApp({
      auth: { jwtSecret: TEST_SECRET, cookieSecure: false, authRateLimit: 2 },
    });
    const attempt = () =>
      request(limited).post('/api/auth/login').send({ email: 'a@example.com', password: 'x' });
    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });
});
