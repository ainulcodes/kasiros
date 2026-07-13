import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '@kasiros/db';
import { bootstrapTenant, getApp, idGen, mintJwt, type TestActor } from './_helpers.js';

// /v1/platform/* — SaaS Platform Management surface + tenant suspension flow.
//
// Platform identities are strictly separate from tenant memberships. These
// tests create a fresh auth_user via /v1/auth/signup, promote them with a
// direct DB write (chicken-and-egg for the first PLATFORM_OWNER), and
// authenticate with a synthetic JWT — the JWT plugin's auth check is just
// the signature; the platform plugin re-reads the role from DB anyway.

async function uniqueEmail() {
  return `t${Date.now().toString(36)}${idGen().slice(-4).toLowerCase()}@example.com`;
}

async function grantPlatformRole(userId: string, roleCode: string) {
  await db.execute(sql`
    INSERT INTO platform_user_role (user_id, role_id)
    SELECT ${userId}, id FROM platform_role WHERE code = ${roleCode}
    ON CONFLICT DO NOTHING
  `);
}

// Create a brand-new auth_user with NO tenant memberships, grant the requested
// platform role, and return a minted JWT for them. Mirrors the real flow:
// /v1/auth/signup → DB-promote → /v1/auth/login.
async function platformActor(roleCode: string): Promise<TestActor> {
  const app = await getApp();
  const email = await uniqueEmail();
  await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: { email, password: 'platform12345', display_name: 'Platform Admin' }
  });
  const login = await app.inject({
    method: 'POST', url: '/v1/auth/login',
    payload: { email, password: 'platform12345' }
  });
  const userId = login.json().data.user.id;
  await grantPlatformRole(userId, roleCode);
  // Use the bootstrap-style JWT so the platform plugin re-reads the role from DB.
  // tenantId stays a placeholder — never used for platform routes.
  return {
    tenantId: '',
    sub: userId,
    role: roleCode,
    token: mintJwt({ sub: userId, tid: '', rol: [], out: [] })
  };
}

describe('/v1/platform — RBAC enforcement', () => {
  it('non-platform user (tenant OWNER) is refused with 403', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/me',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(403);
  });

  it('login response carries platform_roles for a platform-only user', async () => {
    const app = await getApp();
    const email = await uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'platform12345' }
    });
    const firstLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'platform12345' }
    });
    const userId = firstLogin.json().data.user.id;
    await grantPlatformRole(userId, 'PLATFORM_SUPPORT');

    const login = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'platform12345' }
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().data.platform_roles).toEqual(['PLATFORM_SUPPORT']);
    // Platform-only users have NO tenants and don't need bootstrap.
    expect(login.json().data.tenants).toHaveLength(0);
    expect(login.json().data.needs_bootstrap).toBe(false);
  });
});

describe('Identity-layer mutual exclusion', () => {
  it('refuses to grant a platform role to a user who is already a tenant member', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const platform = await platformActor('PLATFORM_OWNER');

    // Invite a real auth_user into the tenant — gives us a target that exists
    // in BOTH auth_user (so the existence check passes) and tenant_user (so
    // the mutex check fires).
    const email = await uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'invite', email, password: 'pw12345678', roles: ['ADMIN'] }
    });
    const list = await app.inject({
      method: 'GET', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const target = list.json().data.find((u: { email: string }) => u.email === email);

    const res = await app.inject({
      method: 'POST', url: `/v1/platform/users/${target.external_id}/roles`,
      headers: { authorization: `Bearer ${platform.token}`, 'idempotency-key': idGen() },
      payload: { role_code: 'PLATFORM_SUPPORT' }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/strictly separate/);
  });

  it('refuses to invite a platform admin into a tenant', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    // Build a platform admin (a fresh auth_user with PLATFORM_OWNER, no tenants).
    const platform = await platformActor('PLATFORM_OWNER');
    // Tenant OWNER tries to attach the platform admin's external_id.
    const res = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        mode: 'attach',
        external_id: platform.sub,
        roles: ['KASIR']
      }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/platform/);
  });

  it('refuses to bootstrap a tenant from a platform admin\'s identity', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_OWNER');
    // Forge a fresh tid for the platform admin (would normally come from a
    // login response). Bootstrap should refuse.
    const synthetic = mintJwt({
      sub: platform.sub,
      tid: `T_${idGen()}`,
      rol: ['OWNER'],
      out: []
    });
    const res = await app.inject({
      method: 'POST', url: '/v1/admin/tenants',
      headers: { authorization: `Bearer ${synthetic}`, 'idempotency-key': idGen() },
      payload: { name: 'My Workspace', plan: 'starter' }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/platform/);
  });
});

describe('/v1/platform/tenants — cross-tenant listing', () => {
  it('PLATFORM_OWNER sees every tenant', async () => {
    const app = await getApp();
    const tenantA = await bootstrapTenant('OWNER');
    const tenantB = await bootstrapTenant('OWNER');
    const platform = await platformActor('PLATFORM_OWNER');

    const res = await app.inject({
      method: 'GET', url: '/v1/platform/tenants',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((t: { tenant_id: string }) => t.tenant_id);
    expect(ids).toContain(tenantA.tenantId);
    expect(ids).toContain(tenantB.tenantId);
  });

  it('search filter narrows by name or id', async () => {
    const app = await getApp();
    const t = await bootstrapTenant('OWNER');
    const platform = await platformActor('PLATFORM_OWNER');
    const res = await app.inject({
      method: 'GET', url: `/v1/platform/tenants?search=${t.tenantId.slice(2, 8)}`,
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((row: { tenant_id: string }) => row.tenant_id);
    expect(ids).toContain(t.tenantId);
  });
});

describe('/v1/platform/tenants/:id — detail + audit', () => {
  it('returns tenant detail with member list and writes an audit row', async () => {
    const app = await getApp();
    const t = await bootstrapTenant('OWNER');
    const platform = await platformActor('PLATFORM_OWNER');

    const res = await app.inject({
      method: 'GET', url: `/v1/platform/tenants/${t.tenantId}`,
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.tenant_id).toBe(t.tenantId);
    expect(res.json().data.members.length).toBeGreaterThan(0);

    // Audit was recorded against the PLATFORM actor (not the tenant OWNER).
    const audit = await app.inject({
      method: 'GET', url: '/v1/platform/audit',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    const found = audit.json().data.find((row: { action: string; targetId: string; actorUserId: string }) =>
      row.action === 'platform.tenant.view' && row.targetId === t.tenantId
    );
    expect(found).toBeTruthy();
    expect(found.actorUserId).toBe(platform.sub);
  });
});

describe('Suspension flow — full round-trip', () => {
  it('PLATFORM suspends → tenant engine route 403s → PLATFORM resumes → engine routes work', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const platform = await platformActor('PLATFORM_OWNER');

    // Tenant is active — tenant OWNER can hit engine routes.
    const before = await app.inject({
      method: 'GET', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(before.statusCode).toBe(200);

    // Platform admin suspends.
    const suspend = await app.inject({
      method: 'POST', url: `/v1/platform/tenants/${owner.tenantId}/suspend`,
      headers: { authorization: `Bearer ${platform.token}`, 'idempotency-key': idGen() },
      payload: { reason: 'payment overdue' }
    });
    expect(suspend.statusCode).toBe(200);
    expect(suspend.json().data.status).toBe('suspended');

    // Tenant engine route now 403s.
    const blocked = await app.inject({
      method: 'GET', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('TENANT_SUSPENDED');
    expect(blocked.json().error.details.reason).toBe('payment overdue');

    // account-status endpoint still works for the tenant OWNER during suspension.
    const accountStatus = await app.inject({
      method: 'GET', url: '/v1/admin/me/account-status',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(accountStatus.statusCode).toBe(200);
    expect(accountStatus.json().data.status).toBe('suspended');

    // Platform admin resumes — engine routes come back for the tenant OWNER.
    const resume = await app.inject({
      method: 'POST', url: `/v1/platform/tenants/${owner.tenantId}/resume`,
      headers: { authorization: `Bearer ${platform.token}`, 'idempotency-key': idGen() }
    });
    expect(resume.statusCode).toBe(200);
    expect(resume.json().data.status).toBe('active');

    const after = await app.inject({
      method: 'GET', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(after.statusCode).toBe(200);
  });
});

describe('Platform role grant + revoke', () => {
  it('grants role to a non-tenant user; refuses to revoke the last OWNER', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_OWNER');

    // Create another platform-eligible user (no tenants).
    const email = await uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'platform12345' }
    });
    const targetLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'platform12345' }
    });
    const targetId = targetLogin.json().data.user.id;

    const grant = await app.inject({
      method: 'POST', url: `/v1/platform/users/${targetId}/roles`,
      headers: { authorization: `Bearer ${platform.token}`, 'idempotency-key': idGen() },
      payload: { role_code: 'PLATFORM_SUPPORT' }
    });
    expect(grant.statusCode).toBe(201);

    // Last-OWNER guard: prune all other OWNERs so our test actor is the only
    // one, then try to revoke their own OWNER role.
    await db.execute(sql`
      DELETE FROM platform_user_role
      WHERE role_id IN (SELECT id FROM platform_role WHERE code = 'PLATFORM_OWNER')
        AND user_id <> ${platform.sub}
    `);

    const revokeSelf = await app.inject({
      method: 'DELETE', url: `/v1/platform/users/${platform.sub}/roles/PLATFORM_OWNER`,
      headers: { authorization: `Bearer ${platform.token}`, 'idempotency-key': idGen() }
    });
    expect(revokeSelf.statusCode).toBe(400);
    expect(revokeSelf.json().error.message).toMatch(/last PLATFORM_OWNER/);
  });
});

describe('Platform reset-password', () => {
  it('mints a working reset link for a tenant member', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const platform = await platformActor('PLATFORM_OWNER');

    // Create a tenant member as the reset target.
    const email = await uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'invite', email, password: 'firstpw123', roles: ['ADMIN'] }
    });
    const list = await app.inject({
      method: 'GET', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const target = list.json().data.find((u: { email: string }) => u.email === email);

    const reset = await app.inject({
      method: 'POST', url: `/v1/platform/users/${target.external_id}/reset-password`,
      headers: { authorization: `Bearer ${platform.token}`, 'idempotency-key': idGen() }
    });
    expect(reset.statusCode).toBe(200);
    const token = (reset.json().data.reset_url as string).split('token=')[1];

    const confirmed = await app.inject({
      method: 'POST', url: '/v1/auth/password-reset/confirm',
      payload: { token, password: 'secondpw456' }
    });
    expect(confirmed.statusCode).toBe(204);

    const login = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'secondpw456' }
    });
    expect(login.statusCode).toBe(200);
  });
});

describe('Health snapshot', () => {
  it('returns counters', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_READONLY');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/health',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.tenants_total).toBeGreaterThan(0);
  });
});
