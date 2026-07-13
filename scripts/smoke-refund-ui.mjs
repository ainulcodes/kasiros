// Smoke for the refund flow:
//   - POST a sale via the terminal pipeline
//   - GET /v1/pos/transactions list (used by /pos/transactions page)
//   - GET /v1/pos/transactions/:id detail (used by /pos/transactions/[id] page)
//   - POST refund with return_to_stock (mirrors the refund modal)
//   - Verify: tx status flips, reversing journal posted, stock returned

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
for (const p of ['/pos/transactions']) {
  const r = await fetch(`${WEB}${p}`);
  log(`GET ${p}`, r.status === 200, `→ ${r.status}`);
}

console.log('\n--- Build a tenant + commit a sale ---');
const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });
await api('POST', '/v1/admin/tenants', { name: 'Refund demo', plan: 'pro' }, token);

const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '40000' }, token)).body.data;
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;

const units = (await api('GET', '/v1/master/units', null, token)).body.data;
const gramUnit = units.find((u) => u.code === 'g');

await api('POST', '/v1/inventory/stock-movements', {
  warehouse_id: wh.id, ingredient_id: ing.id, qty_change: '1000', movement_type: 'opening'
}, token);
await api('POST', '/v1/inventory/recipes', {
  product_id: product.id,
  yield_qty: '1',
  yield_unit_id: gramUnit.id,
  ingredients: [{ ingredient_id: ing.id, qty: '150', unit_id: gramUnit.id }]
}, token);

const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;

const commit = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  warehouse_id: wh.id,
  items: [{ product_id: product.id, qty: '2' }],
  payment: { method: 'cash', amount: '80000' }
}, token);
const txId = commit.body?.data?.id;
log('committed sale of 2 lattes for 80000', commit.status === 201,
    `→ ${commit.body?.data?.receiptNumber}`);

console.log('\n--- Transactions list page (GET /v1/pos/transactions) ---');
const list = await api('GET', '/v1/pos/transactions', null, token);
log('list returns the new tx',
    list.status === 200 && list.body?.data?.some((t) => t.id === txId),
    `→ ${list.body?.data?.length} row(s)`);

console.log('\n--- Transaction detail page (GET /v1/pos/transactions/:id) ---');
const detail = await api('GET', `/v1/pos/transactions/${txId}`, null, token);
const tx = detail.body?.data;
log('detail returns items + payments + empty refunds[]',
    detail.status === 200 && tx.items.length === 1 && tx.payments.length === 1 && tx.refunds.length === 0);

console.log('\n--- Stock before refund (1000g - 300g = 700g) ---');
const balBefore = await api('GET',
  `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token);
log('milk balance is 700g',
    Number(balBefore.body?.data?.[0]?.qtyOnHand) === 700,
    `→ ${balBefore.body?.data?.[0]?.qtyOnHand}`);

console.log('\n--- Refund 1 of 2 lattes WITH return_to_stock ---');
const txItemId = tx.items[0].id;
const refund = await api('POST', `/v1/pos/transactions/${txId}/refund`, {
  items: [{ transaction_item_id: txItemId, qty: '1', return_to_stock: true }],
  reason: 'customer changed mind',
  warehouse_id: wh.id
}, token);
log('refund POST returns 201 + new_transaction_status',
    refund.status === 201,
    `→ status=${refund.body?.data?.new_transaction_status} amount=${refund.body?.data?.totalAmount}`);

console.log('\n--- Visible side-effects of the refund ---');

// 1. Tx status flipped to partial_refunded (1 of 2 refunded)
const detailAfter = await api('GET', `/v1/pos/transactions/${txId}`, null, token);
log('tx status is partial_refunded',
    detailAfter.body?.data?.status === 'partial_refunded',
    `→ ${detailAfter.body?.data?.status}`);
log('refund history shows 1 refund with 1 line',
    detailAfter.body?.data?.refunds?.length === 1 &&
    detailAfter.body?.data?.refunds[0].items.length === 1);

// 2. Reversing journal posted, balanced
const journals = await api('GET',
  `/v1/finance/journals?source_id=${refund.body?.data?.id}`, null, token);
const jr = journals.body?.data?.[0];
log('reversing journal posted + balanced',
    !!jr && jr.journalType === 'reversing' && Number(jr.totalDebit) === Number(jr.totalCredit),
    jr ? `Dr=Cr=${jr.totalDebit}` : '(missing)');

// 3. Stock returned: 700 + 150 = 850
const balAfter = await api('GET',
  `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token);
log('milk balance returned to 850g (was 700, refunded 1 latte = 150g)',
    Number(balAfter.body?.data?.[0]?.qtyOnHand) === 850,
    `→ ${balAfter.body?.data?.[0]?.qtyOnHand}`);

console.log('\n--- Refund-cap rejection: try to refund another 5 ---');
const overRefund = await api('POST', `/v1/pos/transactions/${txId}/refund`, {
  items: [{ transaction_item_id: txItemId, qty: '5' }]
}, token);
log('refund > available qty rejected',
    overRefund.status === 400,
    `→ ${overRefund.status} ${overRefund.body?.error?.code}`);

console.log(failures === 0 ? '\n✓ refund flow fully visible end-to-end' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
