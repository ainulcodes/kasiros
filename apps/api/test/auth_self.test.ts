import { beforeEach, describe, expect, it } from 'vitest';
import { getApp, idGen } from './_helpers.js';
import { setMailer, type EmailMessage, type Mailer } from '../src/lib/mailer.js';

// Self-hosted email + password auth — signup → login → password reset → email verify.
// Uses an in-memory MockMailer that the tests inspect to grab the reset / verify tokens.

class MockMailer implements Mailer {
  sent: EmailMessage[] = [];
  async send(msg: EmailMessage) { this.sent.push(msg); }
  reset() { this.sent = []; }
  // Extract the token from URLs like "/auth/reset-password?token=XXX" or
  // "/auth/verify-email?token=XXX" embedded in the email body.
  lastTokenFor(_kind: 'reset' | 'verify'): string {
    const match = this.sent[this.sent.length - 1]?.text.match(/token=([A-Za-z0-9_-]+)/);
    if (!match) throw new Error('no token in last email');
    return match[1];
  }
}

const mock = new MockMailer();
setMailer(mock);

const uniqueEmail = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;

describe('Self-hosted auth (/v1/auth/*)', () => {
  beforeEach(() => mock.reset());

  it('signup creates an account and sends verification email', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/signup',
      payload: { email, password: 'correct-horse-battery-staple', display_name: 'Test' }
    });
    expect(res.statusCode).toBe(204);
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0].to).toBe(email);
    expect(mock.sent[0].subject).toMatch(/verify/i);
  });

  it('signup with the same email returns 204 silently (anti-enumeration)', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'p1234567' }
    });
    mock.reset();
    const second = await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'differentp' }
    });
    expect(second.statusCode).toBe(204);
    // No second welcome email sent.
    expect(mock.sent).toHaveLength(0);
  });

  it('rejects weak password and bad email', async () => {
    const app = await getApp();
    const r1 = await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email: 'notanemail', password: 'longenough' }
    });
    expect(r1.statusCode).toBe(400);

    const r2 = await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email: uniqueEmail(), password: 'short' }
    });
    expect(r2.statusCode).toBe(400);
  });

  it('login returns a JWT + tenant list (empty for fresh signup → needs_bootstrap)', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'longenough' }
    });
    const res = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.token).toBeTruthy();
    expect(res.json().data.user.email).toBe(email);
    expect(res.json().data.tenants).toEqual([]);
    expect(res.json().data.needs_bootstrap).toBe(true);
    expect(res.json().data.active_tenant_id).toMatch(/^T_/);
  });

  it('login is anti-enumeration: wrong password and missing user both 401 with same message', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'longenough' }
    });
    const wrongPw = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'WRONGPASS' }
    });
    const noSuchUser = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email: 'nobody@example.com', password: 'WRONGPASS' }
    });
    expect(wrongPw.statusCode).toBe(401);
    expect(noSuchUser.statusCode).toBe(401);
    expect(wrongPw.json().error.message).toBe(noSuchUser.json().error.message);
  });

  it('account locks after 5 failed logins in the window', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'longenough' }
    });
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST', url: '/v1/auth/login',
        payload: { email, password: 'WRONGPASS' }
      });
    }
    const locked = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }   // correct now, but locked
    });
    expect(locked.statusCode).toBe(423);
    expect(locked.json().error.code).toBe('LOCKED');
  });

  it('password reset: request → email → confirm → can log in with new password', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'oldpassword1' }
    });
    mock.reset();

    const req = await app.inject({
      method: 'POST', url: '/v1/auth/password-reset/request',
      payload: { email }
    });
    expect(req.statusCode).toBe(204);
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0].subject).toMatch(/reset/i);
    const token = mock.lastTokenFor('reset');

    const confirm = await app.inject({
      method: 'POST', url: '/v1/auth/password-reset/confirm',
      payload: { token, password: 'newpassword1' }
    });
    expect(confirm.statusCode).toBe(204);

    // Re-using the same token is rejected.
    const replay = await app.inject({
      method: 'POST', url: '/v1/auth/password-reset/confirm',
      payload: { token, password: 'newpassword2' }
    });
    expect(replay.statusCode).toBe(400);

    // Old password no longer works.
    const oldLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'oldpassword1' }
    });
    expect(oldLogin.statusCode).toBe(401);

    // New password works.
    const newLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'newpassword1' }
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it('password reset request for unknown email still returns 204 (anti-enumeration)', async () => {
    const app = await getApp();
    const res = await app.inject({
      method: 'POST', url: '/v1/auth/password-reset/request',
      payload: { email: 'doesnotexist@example.com' }
    });
    expect(res.statusCode).toBe(204);
    expect(mock.sent).toHaveLength(0);
  });

  it('email verify: signup → take token → verify → email_verified_at set', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    mock.reset();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'longenough' }
    });
    const token = mock.lastTokenFor('verify');

    const verify = await app.inject({
      method: 'POST', url: '/v1/auth/email/verify',
      payload: { token }
    });
    expect(verify.statusCode).toBe(204);

    // Login now reports email_verified=true.
    const login = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }
    });
    expect(login.json().data.user.email_verified).toBe(true);

    // Re-using the same verification token is rejected.
    const replay = await app.inject({
      method: 'POST', url: '/v1/auth/email/verify',
      payload: { token }
    });
    expect(replay.statusCode).toBe(400);
  });

  it('multi-tenant: login lists all tenants with names; switch mints fresh JWT', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'longenough' }
    });

    // First login → fresh signup → mints bootstrap tenant id + OWNER role.
    const firstLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }
    });
    const firstToken = firstLogin.json().data.token;
    const firstTenantId = firstLogin.json().data.active_tenant_id;

    // Bootstrap tenant A.
    const tenantA = await app.inject({
      method: 'POST', url: '/v1/admin/tenants',
      headers: { authorization: `Bearer ${firstToken}`, 'idempotency-key': idGen() },
      payload: { name: 'Tenant A', plan: 'pro' }
    });
    expect(tenantA.statusCode).toBe(201);

    // Second login → user belongs to one tenant now (A).
    const secondLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }
    });
    expect(secondLogin.json().data.tenants).toHaveLength(1);
    expect(secondLogin.json().data.tenants[0].name).toBe('Tenant A');
    expect(secondLogin.json().data.tenants[0].tenantId).toBe(firstTenantId);
    expect(secondLogin.json().data.needs_bootstrap).toBe(false);

    // Simulate "user was invited to a second workspace" by inserting tenant B
    // + tenant_user row directly. Migrations run as superuser bypasses RLS;
    // we use raw SQL here so RLS context isn't required.
    const { db } = await import('@kasiros/db');
    const { sql } = await import('drizzle-orm');
    const { newId } = await import('@kasiros/ids');
    const secondTenantId = `T_${newId()}`;
    const userId = secondLogin.json().data.user.id;
    await db.execute(sql`SELECT set_config('app.tenant_id', ${secondTenantId}, true)`);
    await db.execute(sql`INSERT INTO tenants (id, name) VALUES (${secondTenantId}, 'Tenant B')`);
    await db.execute(sql`
      INSERT INTO tenant_user (id, tenant_id, external_id, display_name, status)
      VALUES (${`TU_${newId()}`}, ${secondTenantId}, ${userId}, 'Test', 'active')
    `);

    // Now login lists BOTH tenants.
    const thirdLogin = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }
    });
    expect(thirdLogin.json().data.tenants).toHaveLength(2);
    const names = thirdLogin.json().data.tenants.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(['Tenant A', 'Tenant B']);

    // Switch to Tenant B with current JWT (no password).
    const switchRes = await app.inject({
      method: 'POST', url: '/v1/auth/switch-tenant',
      headers: { authorization: `Bearer ${thirdLogin.json().data.token}` },
      payload: { tenant_id: secondTenantId }
    });
    expect(switchRes.statusCode).toBe(200);
    expect(switchRes.json().data.active_tenant_id).toBe(secondTenantId);
    expect(switchRes.json().data.active_tenant_name).toBe('Tenant B');
    expect(switchRes.json().data.token).toBeTruthy();
    expect(switchRes.json().data.token).not.toBe(thirdLogin.json().data.token);

    // Switching to a tenant you're NOT a member of → 403.
    const denied = await app.inject({
      method: 'POST', url: '/v1/auth/switch-tenant',
      headers: { authorization: `Bearer ${thirdLogin.json().data.token}` },
      payload: { tenant_id: 'T_NOTYOURS' }
    });
    expect(denied.statusCode).toBe(403);
  });

  it('login JWT can call protected endpoints (full integration)', async () => {
    const app = await getApp();
    const email = uniqueEmail();
    await app.inject({
      method: 'POST', url: '/v1/auth/signup',
      payload: { email, password: 'longenough' }
    });
    const login = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email, password: 'longenough' }
    });
    const token = login.json().data.token;

    // Capabilities require auth — calling with this JWT should hit
    // BOOTSTRAP_REQUIRED (since no tenant exists yet), proving the JWT verified.
    const caps = await app.inject({
      method: 'GET', url: '/v1/admin/me/capabilities',
      headers: { authorization: `Bearer ${token}` }
    });
    // Either 200 (got capabilities) or 409 (bootstrap required) — both prove
    // the JWT was accepted. 401 would mean auth-plugin rejection.
    expect([200, 409]).toContain(caps.statusCode);
  });
});
