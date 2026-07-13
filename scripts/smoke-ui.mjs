// Browser-equivalent smoke test for the new web UI flow.
// Mirrors what apps/web/lib/auth.tsx does on login: mint a JWT client-side,
// hit the onboarding endpoint, then exercise the master/products page API.

import { createHmac, randomBytes } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:4000';
const WEB = process.env.WEB ?? 'http://localhost:3001';
const SECRET = process.env.JWT_SECRET ?? 'changeme';

const tsBase = () => Date.now().toString(36).toUpperCase().padStart(10, '0');
const idGen = () => tsBase() + randomBytes(8).toString('hex').toUpperCase().slice(0, 16);

const b64url = (s) => Buffer.from(s).toString('base64')
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function mintJwt(claims) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ iat: now, exp: now + 600, ...claims }));
  const data = `${header}.${payload}`;
  const sig = createHmac('sha256', SECRET).update(data).digest('base64')
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return `${data}.${sig}`;
}

async function api(method, path, body, token) {
  const headers = { authorization: `Bearer ${token}` };
  if (body) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = idGen();
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

let failures = 0;
const log = (label, status, expect, hint = '') => {
  const ok = status === expect || (Array.isArray(expect) && expect.includes(status));
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(56)} ${status}  ${hint}`);
};

console.log('--- Web UI routes (Next.js dev server) ---');
const r1 = await fetch(`${WEB}/login`);
log('GET /login', r1.status, 200);
const r2 = await fetch(`${WEB}/onboarding`);
log('GET /onboarding', r2.status, 200);
const r3 = await fetch(`${WEB}/`);
log('GET /', r3.status, 200);

console.log('\n--- "Login" flow (auth.tsx mints JWT, then bootstraps tenant) ---');
const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

const onboard = await api('POST', '/v1/admin/tenants', { name: 'Demo UI Tenant', plan: 'pro' }, token);
log('POST /v1/admin/tenants (onboarding)', onboard.status, 201,
    `→ tenant_id=${onboard.body?.data?.id?.slice(0, 12)}…`);

const caps = await api('GET', '/v1/admin/me/capabilities', null, token);
log('GET /v1/admin/me/capabilities (sidebar)', caps.status, 200,
    `→ engines=[${caps.body?.engines?.map((e) => e.id).join(',')}]`);

console.log('\n--- Products page flows ---');
const empty = await api('GET', '/v1/master/products', null, token);
log('GET /v1/master/products (empty list)', empty.status, 200,
    `→ ${empty.body?.data?.length ?? 0} rows`);

const create = await api('POST', '/v1/master/products', {
  name: 'Latte from UI',
  sku: `UI-LAT-${idGen().slice(-6)}`,
  base_price: '40000'
}, token);
log('POST /v1/master/products (UI form)', create.status, 201,
    `→ ${create.body?.data?.sku}`);

const search = await api('GET', '/v1/master/products?q=Latte', null, token);
log('GET /v1/master/products?q=Latte (FTS via search box)', search.status, 200,
    `→ ${search.body?.data?.length} match(es)`);

console.log(failures === 0 ? '\n✓ all UI flow checks passed' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
