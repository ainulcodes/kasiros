import { createHmac, randomBytes } from 'node:crypto';
import { afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

const SECRET = process.env.JWT_SECRET ?? 'changeme';

const tsBase = () => Date.now().toString(36).toUpperCase().padStart(10, '0');
export const idGen = () => tsBase() + randomBytes(8).toString('hex').toUpperCase().slice(0, 16);

const b64url = (s: string) =>
  Buffer.from(s).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export function mintJwt(claims: Record<string, unknown>) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ iat: now, exp: now + 300, ...claims }));
  const data = `${header}.${payload}`;
  const sig = createHmac('sha256', SECRET)
    .update(data)
    .digest('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return `${data}.${sig}`;
}

export type TestActor = {
  tenantId: string;
  sub: string;
  token: string;
  role: string;
};

export function actor(role: string, tenantId = `T_${idGen()}`): TestActor {
  const sub = idGen();
  return {
    tenantId,
    sub,
    role,
    token: mintJwt({ sub, tid: tenantId, rol: [role], out: [] })
  };
}

let _app: FastifyInstance | undefined;

export async function getApp() {
  if (!_app) {
    _app = await buildApp({ disableRateLimit: true, disableRelay: true });
    afterAll(async () => {
      await _app?.close();
      _app = undefined;
    });
  }
  return _app;
}

// Bootstrap a tenant + its OWNER user (the JWT subject becomes the OWNER).
// Returns the OWNER actor for downstream calls.
export async function bootstrapTenant(
  role: string = 'OWNER',
  plan: 'starter' | 'pro' | 'enterprise' | 'custom' = 'starter'
): Promise<TestActor> {
  const owner = actor(role);
  const app = await getApp();
  const res = await app.inject({
    method: 'POST',
    url: '/v1/admin/tenants',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { name: owner.tenantId, plan }
  });
  if (res.statusCode !== 201) {
    throw new Error(`bootstrapTenant failed: ${res.statusCode} ${res.body}`);
  }
  return owner;
}

// Provision an extra user inside an existing tenant (caller must already be OWNER).
export async function inviteUser(owner: TestActor, role: string): Promise<TestActor> {
  const newActor: TestActor = (() => {
    const sub = idGen();
    return {
      tenantId: owner.tenantId,
      sub,
      role,
      token: mintJwt({ sub, tid: owner.tenantId, rol: [role], out: [] })
    };
  })();

  const app = await getApp();
  const res = await app.inject({
    method: 'POST',
    url: '/v1/admin/users',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { external_id: newActor.sub, display_name: role, roles: [role] }
  });
  if (res.statusCode !== 201) {
    throw new Error(`inviteUser(${role}) failed: ${res.statusCode} ${res.body}`);
  }
  return newActor;
}
