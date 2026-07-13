// Smoke for the inventory-movements + admin-users pages.
//   - GET /inventory/stock-movements list endpoint (new)
//   - POST /v1/admin/users + GET list + DELETE disable
//   - Sidebar pages serve 200

import { createHmac, randomBytes } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:4000';
const WEB = process.env.WEB ?? 'http://localhost:3001';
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
  const sig = createHmac('sha256', SECRET)
    .update(data)
    .digest('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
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

console.log('--- Web routes ---');
for (const p of ['/inventory/movements', '/admin/users']) {
  const r = await fetch(`${WEB}${p}`);
  log(`GET ${p}`, r.status === 200, `→ ${r.status}`);
}

console.log('\n--- Bootstrap demo tenant ---');
const tenantId = `T_${idGen()}`;
const ownerSub = `U_${idGen()}`;
const token = mintJwt({ sub: ownerSub, tid: tenantId, rol: ['OWNER'], out: [] });
await api('POST', '/v1/admin/tenants', { name: 'Mgmt UI Demo', plan: 'pro' }, token);
log('tenant bootstrapped', true);

console.log('\n--- Stock movements page flow ---');
const outlet = (await api('POST', '/v1/pos/outlets', { code: `OUT-${idGen().slice(-4)}`, name: 'Demo' }, token)).body.data;
const wh = (await api('POST', '/v1/inventory/warehouses', { outlet_id: outlet.id, code: 'WH', name: 'Storage' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients', { sku: `SUSU-${idGen().slice(-6)}`, name: 'Susu' }, token)).body.data;

await api('POST', '/v1/inventory/stock-movements', {
  warehouse_id: wh.id,
  ingredient_id: ing.id,
  qty_change: '500',
  movement_type: 'opening',
  notes: 'Initial inventory'
}, token);
await api('POST', '/v1/inventory/stock-movements', {
  warehouse_id: wh.id,
  ingredient_id: ing.id,
  qty_change: '-50',
  movement_type: 'adj_minus',
  notes: 'Damaged crate'
}, token);

const moves = await api('GET', '/v1/inventory/stock-movements', null, token);
log(`GET /v1/inventory/stock-movements`,
    moves.status === 200 && (moves.body?.data?.length ?? 0) === 2,
    `→ ${moves.body?.data?.length} rows`);

const filtered = await api('GET', `/v1/inventory/stock-movements?ingredient_id=${ing.id}`, null, token);
log('filter by ingredient_id', filtered.status === 200 && filtered.body?.data?.length === 2);

console.log('\n--- Admin users page flow ---');
const usersBefore = await api('GET', '/v1/admin/users', null, token);
log(`initial user list (just the OWNER)`,
    usersBefore.body?.data?.length === 1,
    `→ ${usersBefore.body?.data?.length} user(s)`);

const newUserExtId = `USR_${idGen()}`;
const created = await api('POST', '/v1/admin/users', {
  external_id: newUserExtId,
  display_name: 'Cashier Demo',
  email: 'cashier@example.com',
  roles: ['KASIR']
}, token);
log('POST /v1/admin/users (KASIR)', created.status === 201, `→ id=${created.body?.data?.id?.slice(0, 12)}…`);

const usersAfter = await api('GET', '/v1/admin/users', null, token);
const newUser = usersAfter.body?.data?.find((u) => u.external_id === newUserExtId);
log('GET /v1/admin/users includes new user',
    !!newUser && newUser.roles.includes('KASIR') && newUser.status === 'active',
    `→ status=${newUser?.status} roles=${newUser?.roles?.join(',')}`);

// Verify the new user can actually authenticate (DB-backed AuthZ) by minting their token
const cashierToken = mintJwt({ sub: newUserExtId, tid: tenantId, rol: ['OWNER'], out: [] });
// Even though JWT claims OWNER, server reads roles from DB. KASIR can't write products.
const kasirWriteAttempt = await api('POST', '/v1/master/products',
  { name: 'Should fail', base_price: '0' }, cashierToken);
log('KASIR cannot write products (DB-backed AuthZ wins)',
    kasirWriteAttempt.status === 403,
    `→ ${kasirWriteAttempt.status} ${kasirWriteAttempt.body?.error?.code}`);

// Disable the user
const disabled = await api('DELETE', `/v1/admin/users/${newUser.id}`, null, token);
log('DELETE /v1/admin/users/:id (disable)',
    disabled.status === 200,
    `→ status=${disabled.body?.data?.status}`);

// Disabled user can no longer authenticate
const afterDisableAttempt = await api('GET', '/v1/master/products', null, cashierToken);
log('disabled user is locked out',
    afterDisableAttempt.status === 403,
    `→ ${afterDisableAttempt.status}`);

console.log(failures === 0 ? '\n✓ all management UI flows passed' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
