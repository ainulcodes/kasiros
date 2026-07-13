// Customer master + NPWP attachment smoke.
//
// What the UI surfaces after this script:
//   • /master/customers       → list with new customer
//   • /pos                    → "Customer" dropdown lets you attach a customer
//   • /pos/transactions/:id   → tx detail shows attached customer + NPWP
//   • /finance/tax            → e-Faktur CSV row has NPWP/NAMA/ALAMAT filled
//
// Cases:
//   1. Customer CRUD: create / list / patch / soft-delete
//   2. NPWP punctuation stripped to digits; invalid lengths rejected
//   3. Commit with customer_id; tx detail shows customerId
//   4. e-Faktur CSV row contains NPWP / NAMA / ALAMAT from the joined customer
//
// Run: API=http://localhost:4000 node scripts/smoke-customer.mjs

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
async function api(method, path, body, token, expectJson = true) {
  const headers = { authorization: `Bearer ${token}` };
  if (body) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = idGen();
  const res = await fetch(`${API}${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  return {
    status: res.status,
    body: expectJson
      ? (() => { try { return JSON.parse(text); } catch { return null; } })()
      : text
  };
}

let failures = 0;
const log = (label, ok, hint = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(64)} ${hint}`);
};

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Customer demo', plan: 'pro' }, token);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: CRUD
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: customer CRUD ---');
const c = await api('POST', '/v1/master/customers', {
  name: 'PT Mitra Sejahtera',
  npwp: '01.234.567.8-901.000',   // punctuated; backend normalizes
  is_pkp: true,
  address: 'Jl. Sudirman No. 1, Jakarta',
  phone: '+62 21 5555-1234'
}, token);
log('create 201', c.status === 201, `status=${c.status}`);
log('NPWP punctuation stripped', c.body?.data?.npwp === '012345678901000',
    `npwp=${c.body?.data?.npwp}`);
log('is_pkp = true', c.body?.data?.isPkp === true, `isPkp=${c.body?.data?.isPkp}`);
const customerId = c.body?.data?.id;

const list = await api('GET', '/v1/master/customers', null, token);
log('list contains the new customer', list.body?.data?.length === 1,
    `count=${list.body?.data?.length}`);

const patch = await api('PATCH', `/v1/master/customers/${customerId}`,
  { phone: '+62 21 9999-0000' }, token);
log('PATCH updates phone', patch.body?.data?.phone === '+62 21 9999-0000',
    `phone=${patch.body?.data?.phone}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: validation
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: validation ---');
const bad = await api('POST', '/v1/master/customers',
  { name: 'X', npwp: '12345' }, token);
log('short NPWP rejected', bad.status === 400, `status=${bad.status}`);
const pkpNoNpwp = await api('POST', '/v1/master/customers',
  { name: 'PKP', is_pkp: true }, token);
log('PKP without NPWP rejected', pkpNoNpwp.status === 400, `status=${pkpNoNpwp.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: attach at POS
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: attach customer at POS commit ---');
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;

const commit = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id, customer_id: customerId,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('commit with customer_id 201', commit.status === 201, `status=${commit.status}`);
log('tx carries customerId', commit.body?.data?.customerId === customerId,
    `customerId=${commit.body?.data?.customerId}`);

// Unknown customer is rejected
const bad2 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id, customer_id: 'BOGUS',
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('unknown customer rejected', bad2.status === 400, `status=${bad2.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: e-Faktur CSV row has NPWP / NAMA / ALAMAT
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: e-Faktur CSV pulls customer NPWP ---');
const today = new Date();
const csv = await api('GET',
  `/v1/finance/tax/exports/efaktur.csv?year=${today.getUTCFullYear()}&month=${today.getUTCMonth() + 1}`,
  null, token, false);
log('CSV 200', csv.status === 200, `status=${csv.status}`);
const csvBody = csv.body ?? '';
log('NPWP present in CSV', csvBody.includes('012345678901000'),
    `match=${csvBody.includes('012345678901000')}`);
log('NAMA present in CSV', csvBody.includes('PT Mitra Sejahtera'),
    `match=${csvBody.includes('PT Mitra Sejahtera')}`);
log('ALAMAT present in CSV', csvBody.includes('Jl. Sudirman'),
    `match=${csvBody.includes('Jl. Sudirman')}`);

console.log(failures === 0
  ? '\n✓ customer master + NPWP attachment end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
