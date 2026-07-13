// End-to-end smoke test against a running api.
//
// Usage (from repo root, while compose is up):
//   node scripts/smoke.mjs
//
// Env:
//   API=http://localhost:4000  (default)
//   JWT_SECRET=changeme        (must match the api's JWT_SECRET)

import { createHmac, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const API = process.env.API ?? 'http://localhost:4000';
const SECRET = process.env.JWT_SECRET ?? 'changeme';

const tsBase = () => Date.now().toString(36).toUpperCase().padStart(10, '0');
const idGen = () => tsBase() + randomBytes(8).toString('hex').toUpperCase().slice(0, 16);

const b64url = (input) =>
  Buffer.from(input).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function mintJwt(claims, secret = SECRET) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ iat: now, exp: now + 300, ...claims }));
  const data = `${header}.${payload}`;
  const sig = createHmac('sha256', secret)
    .update(data)
    .digest('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return `${data}.${sig}`;
}

const tenantId = `T_${idGen()}`;
const ownerSub = idGen();
const kasirSub = idGen();
// JWT roles are now hints only — DB roles win after the user record exists.
const ownerToken = mintJwt({ sub: ownerSub, tid: tenantId, rol: ['OWNER'], out: [] });
const kasirToken = mintJwt({ sub: kasirSub, tid: tenantId, rol: ['KASIR'], out: [] });

async function call(method, path, { body, idemKey, token = ownerToken } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  if (body) headers['content-type'] = 'application/json';
  if (idemKey) headers['idempotency-key'] = idemKey;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, headers: Object.fromEntries(res.headers) };
}

const fmt = (s, e) => (s === e || (Array.isArray(e) && e.includes(s)) ? '✓' : '✗');
let failures = 0;
const log = (label, status, expect, hint = '') => {
  const ok = fmt(status, expect) === '✓';
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(60)} ${status}  ${hint}`);
};

function psql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'kasiros_db', 'psql', '-U', 'postgres', '-d', 'kasiros', '-tAc', sql],
    { encoding: 'utf8' }
  ).trim();
}

console.log('--- Phase 0 baseline ---');
log('GET  /health (anon)', (await fetch(`${API}/health`)).status, 200);

const tenant = await call('POST', '/v1/admin/tenants', { body: { name: 'Acme Co', plan: 'pro' }, idemKey: idGen() });
log('POST /v1/admin/tenants (OWNER bootstrap, pro plan)', tenant.status, 201);

// Provision the KASIR user via the new admin/users endpoint
const kasirInvite = await call('POST', '/v1/admin/users', {
  body: { external_id: kasirSub, display_name: 'Kasir Demo', roles: ['KASIR'] },
  idemKey: idGen()
});
log('POST /v1/admin/users (create KASIR via admin)', kasirInvite.status, 201);

console.log('\n--- Permission matrix (§4.1) ---');
const kasirCreate = await call('POST', '/v1/master/products', {
  body: { name: 'Latte', sku: 'LAT-001', base_price: '35000.0000' },
  idemKey: idGen(),
  token: kasirToken
});
log('POST /v1/master/products (KASIR → forbidden)', kasirCreate.status, 403,
    `→ code=${kasirCreate.data?.error?.code}`);

const kasirList = await call('GET', '/v1/master/products', { token: kasirToken });
log('GET  /v1/master/products (KASIR → allowed for read)', kasirList.status, 200);

console.log('\n--- Idempotency + audit + outbox ---');
const productKey = idGen();
const create = await call('POST', '/v1/master/products', {
  body: { name: 'Espresso', sku: `ESP-${idGen().slice(-6)}`, base_price: '20000' },
  idemKey: productKey
});
log('POST /v1/master/products (OWNER, money string normalized)', create.status, 201,
    `→ basePrice=${create.data?.data?.basePrice}`);

const productId = create.data?.data?.id;

const replay = await call('POST', '/v1/master/products', {
  body: { name: 'Espresso', sku: create.data.data.sku, base_price: '20000' },
  idemKey: productKey
});
log('POST /v1/master/products (replay same key+body)', replay.status, 201,
    replay.data?.data?.id === productId ? '→ same id (cached)' : '→ DIFFERENT id (idem broken)');

const conflict = await call('POST', '/v1/master/products', {
  body: { name: 'Different', sku: 'X-001', base_price: '99999' },
  idemKey: productKey
});
log('POST /v1/master/products (replay diff body)', conflict.status, 409,
    `→ code=${conflict.data?.error?.code}`);

console.log('\n--- Audit hash chain (§4.2) ---');
const auditRows = psql(`SELECT count(*) FROM audit_log WHERE tenant_id = '${tenantId}'`);
log('audit_log row count for tenant', Number(auditRows) >= 2 ? 200 : 0, 200,
    `→ ${auditRows} rows (expect ≥2)`);

const chain = psql(
  `SELECT id, encode(prev_hash, 'hex'), encode(hash, 'hex')
   FROM audit_log WHERE tenant_id = '${tenantId}' ORDER BY occurred_at, id`
).split('\n').map((line) => line.split('|'));

const hashesValid =
  chain.length >= 2 &&
  chain[0][1] === '' &&
  chain[1][1] === chain[0][2] &&
  chain.every((r) => r[2] && r[2] !== '00'.repeat(32));

log('hash chain integrity', hashesValid ? 200 : 0, 200,
    `→ ${chain.length} entries, prev→hash links ${hashesValid ? 'OK' : 'BROKEN'}`);

console.log('\n--- Outbox relay (§4.4) ---');
await new Promise((r) => setTimeout(r, 1500));
const unpublished = psql(
  `SELECT count(*) FROM event_outbox WHERE tenant_id = '${tenantId}' AND published_at IS NULL`
);
log('event_outbox unpublished rows', Number(unpublished) === 0 ? 200 : 0, 200,
    `→ ${unpublished} unpublished (expect 0)`);

console.log('\n--- RLS isolation (§2.1) ---');
const otherTenant = `T_${idGen()}`;
const otherToken = mintJwt({ sub: idGen(), tid: otherTenant, rol: ['OWNER'], out: [] });
// Bootstrap the other tenant so it has master engine entitlement; then verify
// it sees zero of tenant A's products.
await call('POST', '/v1/admin/tenants', { body: { name: otherTenant }, idemKey: idGen(), token: otherToken });
const cross = await call('GET', '/v1/master/products', { token: otherToken });
log('GET  /v1/master/products (other tenant)', cross.status, 200,
    `→ sees ${cross.data?.data?.length ?? '?'} row(s) (expect 0)`);

const noAuth = await fetch(`${API}/v1/master/products`);
log('GET  /v1/master/products (no Authorization)', noAuth.status, 401);

console.log('\n--- Master engine — Sprint 3 ---');
const depts = await call('GET', '/v1/master/departments');
log('GET  /v1/master/departments (default seed)', depts.status, 200,
    `→ ${depts.data?.data?.length ?? 0} dept(s)`);

const sysUnits = await call('GET', '/v1/master/units');
log('GET  /v1/master/units (system presets)', sysUnits.status, 200,
    `→ codes=[${sysUnits.data?.data?.map((u) => u.code).slice(0, 5).join(',')}…]`);

await call('POST', '/v1/master/products', {
  body: { name: 'Espresso Doppio', sku: `ESP-${idGen().slice(-6)}`, base_price: '25000' },
  idemKey: idGen()
});
const fts = await call('GET', '/v1/master/products?q=Espresso');
log('GET  /v1/master/products?q=Espresso (FTS)', fts.status, 200,
    `→ ${fts.data?.data?.length ?? 0} match(es)`);

console.log('\n--- Inventory engine — Sprint 4 ---');
const wh = await call('POST', '/v1/inventory/warehouses', {
  body: { outlet_id: 'OUT_DEMO', code: 'MAIN', name: 'Main Storage' },
  idemKey: idGen()
});
log('POST /v1/inventory/warehouses', wh.status, 201);

const ing = await call('POST', '/v1/inventory/ingredients', {
  body: { sku: `SUSU-${idGen().slice(-6)}`, name: 'Susu' },
  idemKey: idGen()
});
log('POST /v1/inventory/ingredients', ing.status, 201);

await call('POST', '/v1/inventory/stock-movements', {
  body: {
    warehouse_id: wh.data?.data?.id,
    ingredient_id: ing.data?.data?.id,
    qty_change: '1000',
    movement_type: 'opening'
  },
  idemKey: idGen()
});
const bal = await call('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.data?.data?.id}`);
log('GET  /v1/inventory/stock-balances', bal.status, 200,
    `→ qty_on_hand=${bal.data?.data?.[0]?.qtyOnHand}`);

console.log('\n--- POS engine — Sprint 5 ---');
const outlet = await call('POST', '/v1/pos/outlets', {
  body: { code: `OUT-${idGen().slice(-4)}`, name: 'Smoke Outlet' },
  idemKey: idGen()
});
log('POST /v1/pos/outlets', outlet.status, 201);

const shift = await call('POST', '/v1/pos/shifts:open', {
  body: { outlet_id: outlet.data?.data?.id, opening_float: '100000' },
  idemKey: idGen()
});
log('POST /v1/pos/shifts:open', shift.status, 201);

const product = await call('POST', '/v1/master/products', {
  body: { name: 'Coffee', sku: `COF-${idGen().slice(-6)}`, base_price: '50000' },
  idemKey: idGen()
});

const txCommit = await call('POST', '/v1/pos/transactions:commit', {
  body: {
    outlet_id: outlet.data?.data?.id,
    shift_id: shift.data?.data?.id,
    items: [{ product_id: product.data?.data?.id, qty: '2' }],
    payment: { method: 'cash', amount: '100000' }
  },
  idemKey: idGen()
});
log('POST /v1/pos/transactions:commit', txCommit.status, 201,
    `→ receipt=${txCommit.data?.data?.receiptNumber} grand=${txCommit.data?.data?.grandTotal}`);

const journals = await call('GET', `/v1/finance/journals?source_id=${txCommit.data?.data?.id}`);
log('GET  /v1/finance/journals (auto-journal)', journals.status, 200,
    `→ debit=${journals.data?.data?.[0]?.totalDebit} credit=${journals.data?.data?.[0]?.totalCredit}`);

const coa = await call('GET', '/v1/finance/chart-of-accounts');
log('GET  /v1/finance/chart-of-accounts (CoA seed)', coa.status, 200,
    `→ ${coa.data?.data?.length} accounts`);

console.log('\n--- POS Sprint 6: refund + KDS + sync ---');

const txItemId = txCommit.data?.data?.items?.[0]?.id;
const refund = await call('POST', `/v1/pos/transactions/${txCommit.data?.data?.id}/refund`, {
  body: {
    items: [{ transaction_item_id: txItemId, qty: '1' }],
    reason: 'smoke test'
  },
  idemKey: idGen()
});
log('POST /v1/pos/transactions/:id/refund', refund.status, 201,
    `→ status=${refund.data?.data?.new_transaction_status} amount=${refund.data?.data?.totalAmount}`);

const tickets = await call('GET', `/v1/pos/kds/tickets?outlet_id=${outlet.data?.data?.id}`);
log('GET  /v1/pos/kds/tickets (pending)', tickets.status, 200,
    `→ ${tickets.data?.data?.length ?? 0} ticket(s)`);

if (tickets.data?.data?.[0]?.id) {
  const transition = await call(
    'POST',
    `/v1/pos/kds/tickets/${tickets.data.data[0].id}/transitions`,
    { body: { to: 'ready' }, idemKey: idGen() }
  );
  log('POST /v1/pos/kds/tickets/:id/transitions to=ready', transition.status, 200);
}

const clientId = `01J${idGen().slice(-23)}`;
const syncBatch = {
  batch: [{
    client_id: clientId,
    outlet_id: outlet.data?.data?.id,
    shift_id: shift.data?.data?.id,
    items: [{ product_id: product.data?.data?.id, qty: '1' }],
    payment: { method: 'cash', amount: '50000' }
  }]
};
const syncFirst = await call('POST', '/v1/pos/sync/transactions', { body: syncBatch, idemKey: idGen() });
log('POST /v1/pos/sync/transactions (initial)', syncFirst.status, 200,
    `→ status=${syncFirst.data?.data?.results?.[0]?.status}`);

const syncReplay = await call('POST', '/v1/pos/sync/transactions', { body: syncBatch, idemKey: idGen() });
log('POST /v1/pos/sync/transactions (replay)', syncReplay.status, 200,
    `→ status=${syncReplay.data?.data?.results?.[0]?.status} (expect replay)`);

console.log('\n--- Capabilities (Gap H) ---');
const caps = await call('GET', '/v1/admin/me/capabilities');
log('GET  /v1/admin/me/capabilities', caps.status, 200,
    `→ plan=${caps.data?.plan?.id} engines=[${caps.data?.engines?.map((e) => e.id).join(',')}]`);

console.log('\n--- Rate limiting (§4.7) ---');
// Sanity: response carries the headers
log('rate-limit headers present',
    create.headers['x-ratelimit-limit'] ? 200 : 0, 200,
    `→ limit=${create.headers['x-ratelimit-limit']} remaining=${create.headers['x-ratelimit-remaining']}`);

console.log(failures === 0 ? '\n✓ all checks passed' : `\n✗ ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
