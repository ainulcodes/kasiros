// Smoke for /admin/settings — exercises the SaaS plug-and-play surface:
//   - GET /v1/admin/subscription + GET /v1/admin/engines (initial plan)
//   - POST /v1/admin/engines/:id/disable + verify ENGINE_NOT_ENTITLED on its routes
//   - POST /v1/admin/engines/:id/enable + verify routes work again, plus dependency auto-enable
//   - PATCH /v1/admin/subscription (plan switch downgrades + revokes)
//   - Disable refusal when an active engine depends on this one

import { createHmac, randomBytes } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:4000';
const SECRET = process.env.JWT_SECRET ?? 'changeme';

const tsBase = () => Date.now().toString(36).toUpperCase().padStart(10, '0');
const idGen = () => tsBase() + randomBytes(8).toString('hex').toUpperCase().slice(0, 16);
const b64url = (s) =>
  Buffer.from(s).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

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
  return { status: res.status, body: await res.json().catch(() => null) };
}

let failures = 0;
const log = (label, ok, hint = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(60)} ${hint}`);
};

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap with pro plan ---');
await api('POST', '/v1/admin/tenants', { name: 'Settings demo', plan: 'pro' }, token);

const sub1 = await api('GET', '/v1/admin/subscription', null, token);
log('GET subscription returns pro',
    sub1.status === 200 && sub1.body?.data?.planId === 'pro');

const eng1 = await api('GET', '/v1/admin/engines', null, token);
const grants1 = eng1.body?.data ?? [];
const active1 = grants1.filter((e) => e.status === 'active').map((e) => e.id);
log('GET engines: pro plan grants admin/master/pos/inventory/finance/crm',
    active1.includes('inventory') && active1.includes('finance') && active1.includes('crm'),
    `→ active=[${active1.join(',')}]`);

console.log('\n--- Disable inventory → its routes 403 ENGINE_NOT_ENTITLED ---');
const disable1 = await api('POST', '/v1/admin/engines/inventory/disable', {}, token);
log('POST disable inventory', disable1.status === 200);

const probeWh = await api('GET', '/v1/inventory/warehouses', null, token);
log('GET /v1/inventory/warehouses returns 403 ENGINE_NOT_ENTITLED',
    probeWh.status === 403 && probeWh.body?.error?.code === 'ENGINE_NOT_ENTITLED');

console.log('\n--- Re-enable inventory; auto-enables master if it had been off ---');
const reEn = await api('POST', '/v1/admin/engines/inventory/enable', {}, token);
log('POST enable inventory cascades dependencies',
    reEn.status === 200 && reEn.body?.data?.enabled?.includes('inventory'),
    `→ enabled=[${reEn.body?.data?.enabled?.join(',')}]`);

const probeWh2 = await api('GET', '/v1/inventory/warehouses', null, token);
log('GET /v1/inventory/warehouses now 200',
    probeWh2.status === 200);

console.log("\n--- Cannot disable 'master' while active children depend on it ---");
const disableMaster = await api('POST', '/v1/admin/engines/master/disable', {}, token);
log("master disable refused (pos + inventory depend on it)",
    disableMaster.status === 400 &&
    !!disableMaster.body?.error?.details?.dependents,
    `→ dependents=[${disableMaster.body?.error?.details?.dependents?.join(',')}]`);

console.log('\n--- Cannot disable admin (always-on) ---');
const disableAdmin = await api('POST', '/v1/admin/engines/admin/disable', {}, token);
log('admin disable refused', disableAdmin.status === 400);

console.log('\n--- Switch plan to starter → revokes pro-only engines ---');
const patch = await api('PATCH', '/v1/admin/subscription', { plan_id: 'starter' }, token);
log('PATCH subscription to starter',
    patch.status === 200 && patch.body?.data?.planId === 'starter');

const eng2 = await api('GET', '/v1/admin/engines', null, token);
const active2 = (eng2.body?.data ?? []).filter((e) => e.status === 'active').map((e) => e.id).sort();
log('starter plan: only admin/master/pos active',
    JSON.stringify(active2) === JSON.stringify(['admin', 'master', 'pos']),
    `→ active=[${active2.join(',')}]`);

const probeFin = await api('GET', '/v1/finance/journals', null, token);
log('finance routes now 403 ENGINE_NOT_ENTITLED',
    probeFin.status === 403 && probeFin.body?.error?.code === 'ENGINE_NOT_ENTITLED');

console.log('\n--- Capabilities endpoint reflects current plan in real time ---');
const caps = await api('GET', '/v1/admin/me/capabilities', null, token);
const capsEngines = (caps.body?.engines ?? []).map((e) => e.id).sort();
log('capabilities matches active engines',
    JSON.stringify(capsEngines) === JSON.stringify(active2));

console.log(failures === 0 ? '\n✓ settings UI flow passes' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
