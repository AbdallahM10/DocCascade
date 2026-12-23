import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

function appWith(mongo: boolean, search: boolean) {
  return createApp({
    health: { pingDb: async () => mongo, pingSearch: async () => search },
  });
}

describe('GET /api/health', () => {
  it('returns 200 when mongo and search are up', async () => {
    const res = await request(appWith(true, true)).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      services: { api: 'ok', mongo: 'ok', search: 'ok' },
    });
  });

  it('returns 503 when the search service is down', async () => {
    const res = await request(appWith(true, false)).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.services.search).toBe('down');
  });

  it('returns 503 when mongo is down', async () => {
    const res = await request(appWith(false, true)).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.services.mongo).toBe('down');
  });
});

describe('unknown routes', () => {
  it('returns 404 JSON for unknown /api paths', async () => {
    const res = await request(appWith(true, true)).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
