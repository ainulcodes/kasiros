// Inventory batches + FEFO smoke (TECHNICAL_DESIGN §8.4).
//
// What the UI surfaces after this script:
//   • /inventory/batches         → batches list w/ remaining qty colored by expiry
//   • /inventory/batches?expiring  → "expiring soon" card highlights the near-due batch
//   • POS commit                 → consumes the earlier-expiring batch first
//
// Run: API=http://localhost:4000 node scripts/smoke-batches.mjs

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
    method, headers, body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

let failures = 0;
const log = (label, ok, hint = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(64)} ${hint}`);
};
const close = (a, b, eps = 0.5) => Math.abs(Number(a) - Number(b)) <= eps;

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Batches demo', plan: 'pro' }, token);
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;
const units = (await api('GET', '/v1/master/units', null, token)).body.data;
const gram = units.find((u) => u.code === 'g');
log('outlet + warehouse + ingredient ready', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: GRN creates a batch with expiry
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: GRN creates batch with expiry ---');
const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const far  = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
await api('POST', '/v1/inventory/goods-receipts', {
  terms: 'cod',
  lines: [{
    ingredient_id: ing.id, warehouse_id: wh.id,
    qty: '200', unit_cost: '50',
    expiry_date: soon, supplier_lot_no: 'LOT-EARLY'
  }]
}, token);
await api('POST', '/v1/inventory/goods-receipts', {
  terms: 'cod',
  lines: [{
    ingredient_id: ing.id, warehouse_id: wh.id,
    qty: '300', unit_cost: '55',
    expiry_date: far, supplier_lot_no: 'LOT-LATE'
  }]
}, token);

const batches = (await api('GET', `/v1/inventory/batches?ingredient_id=${ing.id}`, null, token)).body.data;
log('2 batches recorded', batches.length === 2, `count=${batches.length}`);
log('FEFO ordering: earlier-expiring first',
    batches[0]?.supplierLotNo === 'LOT-EARLY',
    `first=${batches[0]?.supplierLotNo}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: POS commit consumes earlier-expiring batch first
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: FEFO at POS commit ---');
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;
await api('POST', '/v1/inventory/recipes', {
  product_id: product.id,
  yield_qty: '1', yield_unit_id: gram.id,
  ingredients: [{ ingredient_id: ing.id, qty: '150', unit_id: gram.id }]
}, token);
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;
const tx = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id, warehouse_id: wh.id,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('commit 201', tx.status === 201);

const afterCommit = (await api('GET', `/v1/inventory/batches?ingredient_id=${ing.id}`, null, token)).body.data;
const earlyAfter = afterCommit.find((b) => b.supplierLotNo === 'LOT-EARLY');
const lateAfter  = afterCommit.find((b) => b.supplierLotNo === 'LOT-LATE');
log('LOT-EARLY 200 → 50 (consumed 150)', close(earlyAfter?.qtyRemaining, 50),
    `qtyRemaining=${earlyAfter?.qtyRemaining}`);
log('LOT-LATE untouched (300)', close(lateAfter?.qtyRemaining, 300),
    `qtyRemaining=${lateAfter?.qtyRemaining}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: void restores the exact batches
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: void reverses FEFO allocs ---');
await api('POST', `/v1/pos/transactions/${tx.body.data.id}/void`, { reason: 'demo' }, token);
const afterVoid = (await api('GET', `/v1/inventory/batches?ingredient_id=${ing.id}`, null, token)).body.data;
const earlyVoid = afterVoid.find((b) => b.supplierLotNo === 'LOT-EARLY');
log('LOT-EARLY restored to 200', close(earlyVoid?.qtyRemaining, 200),
    `qtyRemaining=${earlyVoid?.qtyRemaining}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: expiring endpoint surfaces the near-due batch
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: expiring filter ---');
const exp = await api('GET', '/v1/inventory/batches/expiring?days=30', null, token);
log('expiring 200', exp.status === 200);
log('LOT-EARLY appears (≤30 days)',
    exp.body?.data?.batches?.some((b) => b.supplierLotNo === 'LOT-EARLY'));
log('LOT-LATE does NOT appear (>30 days)',
    !exp.body?.data?.batches?.some((b) => b.supplierLotNo === 'LOT-LATE'));

console.log(failures === 0
  ? '\n✓ batches + FEFO end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
