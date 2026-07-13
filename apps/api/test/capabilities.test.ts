import { describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { bootstrapTenant, getApp } from './_helpers.js';

// Direct admin connection used by tests to flip engine grants without going
// through the (locked-down) tenant API. Mirrors `withDisabledEngines` per
// SPRINT_PLAN.md → Sprint 2.5 → M.
const adminPool = new Pool({
  connectionString:
    process.env.MIGRATIONS_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/kasiros'
});

async function disableEngine(tenantId: string, engineId: string) {
  await adminPool.query(
    `UPDATE tenant_engine_grant SET status = 'disabled', disabled_at = now()
     WHERE tenant_id = $1 AND engine_id = $2`,
    [tenantId, engineId]
  );
}

describe('GET /v1/admin/me/capabilities', () => {
  it('returns the bootstrapped tenant + plan + engines', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'GET',
      url: '/v1/admin/me/capabilities',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.tenant.id).toBe(owner.tenantId);
    expect(body.plan.id).toBe('starter');
    const engineIds = body.engines.map((e: { id: string }) => e.id).sort();
    // Starter = admin + master + pos.
    expect(engineIds).toEqual(['admin', 'master', 'pos']);
    // OWNER must see master.product.write among permissions.
    const master = body.engines.find((e: { id: string }) => e.id === 'master');
    expect(master.permissions).toContain('master.product.write');

    // The admin engine carries the `tenant.*` perms even though they aren't
    // prefixed with `admin.` — without this the sidebar hides Users / Docs /
    // Settings for the OWNER because the web flattens permissions per engine.
    const admin = body.engines.find((e: { id: string }) => e.id === 'admin');
    expect(admin.permissions).toContain('tenant.read');
    expect(admin.permissions).toContain('tenant.write');
  });

  it('drops engine from capabilities when grant is disabled', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');

    await disableEngine(owner.tenantId, 'master');

    const res = await app.inject({
      method: 'GET',
      url: '/v1/admin/me/capabilities',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const ids = res.json().engines.map((e: { id: string }) => e.id);
    expect(ids).not.toContain('master');

    // And master routes now 403 with ENGINE_NOT_ENTITLED.
    const probe = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(probe.statusCode).toBe(403);
    expect(probe.json().error.code).toBe('ENGINE_NOT_ENTITLED');
  });
});
