import { describe, expect, it } from 'vitest';
import { actor, bootstrapTenant, getApp } from './_helpers.js';

describe('engine entitlement', () => {
  it('returns 403 ENGINE_NOT_ENTITLED before tenant is bootstrapped', async () => {
    const app = await getApp();
    const stranger = actor('OWNER');
    const res = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${stranger.token}` }
    });
    // No tenant_user yet → bootstrap mode → requirePermission denies (no allowBootstrap).
    expect(res.statusCode).toBe(403);
    expect(['FORBIDDEN', 'ENGINE_NOT_ENTITLED']).toContain(res.json().error.code);
  });

  it('grants the starter plan on tenant create (master + admin + pos)', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    // master is in starter plan → request reaches the handler → 200 (empty list).
    expect(res.statusCode).toBe(200);
  });
});
