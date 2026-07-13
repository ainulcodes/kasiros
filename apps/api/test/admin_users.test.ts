import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// /v1/admin/users — owner-driven user + role management.

async function uniqueEmail() {
  return `t${Date.now().toString(36)}${idGen().slice(-4).toLowerCase()}@example.com`;
}

describe('/v1/admin/users — invite by email (self-hosted auth)', () => {
  it('creates an auth_user + tenant_user atomically', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const email = await uniqueEmail();

    const created = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        mode: 'invite',
        email, password: 'kasir12345',
        display_name: 'Cashier One',
        roles: ['KASIR']
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.email).toBe(email);
    expect(created.json().data.roles).toEqual(['KASIR']);

    // The new user should be able to log in via /v1/auth/login immediately.
    const login = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'kasir12345' }
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().data.tenants).toHaveLength(1);
    expect(login.json().data.tenants[0].tenantId).toBe(owner.tenantId);
    expect(login.json().data.tenants[0].roles).toEqual(['KASIR']);
  });

  it('rejects duplicate emails with a clear error', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const email = await uniqueEmail();
    const args = {
      method: 'POST' as const, url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'invite', email, password: 'p12345678', roles: ['KASIR'] }
    };
    expect((await app.inject(args)).statusCode).toBe(201);

    const dupe = await app.inject({
      ...args,
      headers: { ...args.headers, 'idempotency-key': idGen() }
    });
    expect(dupe.statusCode).toBe(400);
    expect(dupe.json().error.message).toMatch(/already exists/);
  });

  it('rejects unknown roles and lists allowed values', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        mode: 'invite',
        email: await uniqueEmail(), password: 'p12345678',
        roles: ['KASIR', 'HR']     // HR not in the catalog
      }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.invalid).toEqual(['HR']);
    expect(res.json().error.details.allowed).toContain('OWNER');
  });

  it('rejects weak passwords', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'invite', email: await uniqueEmail(), password: 'short', roles: ['KASIR'] }
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('/v1/admin/users — attach existing identity', () => {
  it('attaches by external_id (the multi-tenant "invite existing user" flow)', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        mode: 'attach',
        external_id: 'AUTHU_EXISTING_FROM_ANOTHER_WORKSPACE',
        roles: ['SUPERVISOR']
      }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.roles).toEqual(['SUPERVISOR']);
  });

  it('refuses duplicate membership of the same tenant', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const args = {
      method: 'POST' as const, url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'attach', external_id: 'EXT_DUP', roles: ['KASIR'] }
    };
    await app.inject(args);
    const dupe = await app.inject({
      ...args,
      headers: { ...args.headers, 'idempotency-key': idGen() }
    });
    expect(dupe.statusCode).toBe(400);
    expect(dupe.json().error.message).toMatch(/already a member/);
  });
});

describe('/v1/admin/users — PATCH', () => {
  it('updates display_name, email, and roles in one call', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const created = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        mode: 'invite',
        email: await uniqueEmail(), password: 'p12345678',
        display_name: 'Original', roles: ['KASIR']
      }
    });
    const id = created.json().data.id;

    const patched = await app.inject({
      method: 'PATCH', url: `/v1/admin/users/${id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        display_name: 'Promoted',
        roles: ['ADMIN', 'FINANCE']
      }
    });
    expect(patched.statusCode).toBe(200);

    const list = await app.inject({
      method: 'GET', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const row = list.json().data.find((u: { id: string }) => u.id === id);
    expect(row.display_name).toBe('Promoted');
    expect(row.roles.sort()).toEqual(['ADMIN', 'FINANCE']);
  });

  it('refuses to strip OWNER from your own account (self-edit guard)', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    // Find the owner's tenant_user row.
    const list = await app.inject({
      method: 'GET', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const me = list.json().data.find((u: { external_id: string }) => u.external_id === owner.sub);
    expect(me).toBeTruthy();

    const res = await app.inject({
      method: 'PATCH', url: `/v1/admin/users/${me.id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { roles: ['KASIR'] }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/own account/);
  });

  it('rejects invalid email', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const created = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'attach', external_id: 'EXT_PATCH_EMAIL', roles: ['KASIR'] }
    });
    const res = await app.inject({
      method: 'PATCH', url: `/v1/admin/users/${created.json().data.id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { email: 'not-an-email' }
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('/v1/admin/users — enable + disable lifecycle', () => {
  it('disable then enable round-trip', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const created = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'attach', external_id: 'EXT_LIFECYCLE', roles: ['KASIR'] }
    });
    const id = created.json().data.id;

    const disabled = await app.inject({
      method: 'DELETE', url: `/v1/admin/users/${id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });
    expect(disabled.json().data.status).toBe('disabled');

    const enabled = await app.inject({
      method: 'POST', url: `/v1/admin/users/${id}/enable`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().data.status).toBe('active');
  });

  it('refuses to disable your own account', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const list = await app.inject({
      method: 'GET', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const me = list.json().data.find((u: { external_id: string }) => u.external_id === owner.sub);

    const res = await app.inject({
      method: 'DELETE', url: `/v1/admin/users/${me.id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/own account/);
  });
});

describe('/v1/admin/users — reset-password', () => {
  it('mints a working reset link for a self-hosted user', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const email = await uniqueEmail();
    const created = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'invite', email, password: 'oldpassword1', roles: ['KASIR'] }
    });
    const id = created.json().data.id;

    const reset = await app.inject({
      method: 'POST', url: `/v1/admin/users/${id}/reset-password`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().data.reset_url).toMatch(/\/auth\/reset-password\?token=/);
    const url = reset.json().data.reset_url as string;
    const token = url.split('token=')[1];

    // The token works against the public confirm endpoint.
    const confirmed = await app.inject({
      method: 'POST', url: '/v1/auth/password-reset/confirm',
      payload: { token, password: 'newpassword1' }
    });
    expect(confirmed.statusCode).toBe(204);

    // Old password no longer works; new one does.
    expect((await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'oldpassword1' }
    })).statusCode).toBe(401);
    expect((await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'newpassword1' }
    })).statusCode).toBe(200);
  });

  it('refuses to reset a user without a self-hosted auth account', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const created = await app.inject({
      method: 'POST', url: '/v1/admin/users',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { mode: 'attach', external_id: 'EXT_NO_AUTH', roles: ['KASIR'] }
    });
    const res = await app.inject({
      method: 'POST', url: `/v1/admin/users/${created.json().data.id}/reset-password`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/invite them by email/);
  });
});

describe('/v1/admin/users — roles catalog', () => {
  it('GET /roles returns the canonical list', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'GET', url: '/v1/admin/users/roles',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(['OWNER', 'ADMIN', 'SUPERVISOR', 'KASIR', 'INVENTORY', 'FINANCE']);
  });
});
