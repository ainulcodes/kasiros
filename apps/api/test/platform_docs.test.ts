import { describe, expect, it, beforeAll } from 'vitest';
import { writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { db } from '@kasiros/db';
import { bootstrapTenant, getApp, idGen, mintJwt, type TestActor } from './_helpers.js';

// /v1/platform/docs — engineering docs viewer for KasirOS staff.

async function platformActor(roleCode: string): Promise<TestActor> {
  const app = await getApp();
  const email = `t${Date.now().toString(36)}${idGen().slice(-4).toLowerCase()}@example.com`;
  await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: { email, password: 'platform12345' }
  });
  const login = await app.inject({
    method: 'POST', url: '/v1/auth/login',
    payload: { email, password: 'platform12345' }
  });
  const userId = login.json().data.user.id;
  await db.execute(sql`
    INSERT INTO platform_user_role (user_id, role_id)
    SELECT ${userId}, id FROM platform_role WHERE code = ${roleCode}
    ON CONFLICT DO NOTHING
  `);
  return {
    tenantId: '',
    sub: userId,
    role: roleCode,
    token: mintJwt({ sub: userId, tid: '', rol: [], out: [] })
  };
}

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kasiros-docs-'));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'README.md'), '# README\n\nHello\n', 'utf8');
  await writeFile(join(dir, 'ROLES.md'), '# Roles\n', 'utf8');
  process.env.KASIROS_DOCS_ROOT = dir;
});

describe('/v1/platform/docs', () => {
  it('PLATFORM_READONLY lists every documented slug', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_READONLY');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/docs',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(200);
    const slugs = res.json().data.map((d: { slug: string }) => d.slug);
    expect(slugs).toEqual(['readme', 'roles', 'platform', 'architecture', 'technical-design', 'sprint-plan', 'prd']);
  });

  it('returns the markdown content for a known slug', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_READONLY');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/docs/readme',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.title).toBe('README');
    expect(d.content).toContain('# README');
  });

  it('404s on unknown slug', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_READONLY');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/docs/bogus',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(404);
  });

  it('404s gracefully when the file isn\'t packaged', async () => {
    const app = await getApp();
    const platform = await platformActor('PLATFORM_READONLY');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/docs/prd',
      headers: { authorization: `Bearer ${platform.token}` }
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toMatch(/not packaged/);
  });

  it('tenant OWNER without platform role is refused (403)', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'GET', url: '/v1/platform/docs',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(403);
  });
});
