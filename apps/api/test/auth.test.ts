import { describe, expect, it } from 'vitest';
import { actor, getApp, mintJwt, idGen } from './_helpers.js';

describe('auth plugin', () => {
  it('lets /health through anonymously', async () => {
    const app = await getApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });

  it('returns 401 with no Authorization', async () => {
    const app = await getApp();
    const res = await app.inject({ method: 'GET', url: '/v1/master/products' });
    expect(res.statusCode).toBe(401);
  });

  it('returns 401 with a tampered signature', async () => {
    const app = await getApp();
    const good = actor('OWNER').token;
    const bad = good.slice(0, -3) + 'AAA';
    const res = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${bad}` }
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns 401 when tid claim is missing', async () => {
    const app = await getApp();
    const noTid = mintJwt({ sub: idGen(), rol: ['OWNER'], out: [] });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${noTid}` }
    });
    expect(res.statusCode).toBe(401);
  });
});
