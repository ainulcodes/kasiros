// Void + shift-reconciliation smoke (TECHNICAL_DESIGN §6.4.1 + §6.5).
//
// A void must atomically undo the whole commit pipeline; a shift must
// reconcile its physical drawer against expected cash. What the UI surfaces:
//   • /pos/transactions/:id  → status badge flips to "voided"
//   • /finance/journals      → a 'reversing' journal mirrors the sale
//   • /inventory/balances    → consumed stock returns to on-hand
//   • /pos/shifts            → Z-report + close variance
//
// Cases:
//   1. Void a cash sale → status voided, reversing journal balanced & mirrored
//   2. Void restores recipe-consumed ingredient stock
//   3. Re-voiding is rejected (terminal)
//   4. Cash-drawer pay_out recorded; bad type rejected
//   5. Z-report expected cash = float + cash − change + in − out − drop,
//      excludes voided sales; close computes zero variance on exact count
//
// Run: API=http://localhost:4000 node scripts/smoke-void-shift.mjs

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
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(62)} ${hint}`);
};
const close = (a, b, eps = 0.5) => Math.abs(Number(a) - Number(b)) <= eps;

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Void/shift demo', plan: 'pro' }, token);
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '100000' }, token)).body.data;
log('tenant + product + outlet + shift (float 100000)', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: void a cash sale → reversing journal
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: void reverses the auto-journal ---');
const sale1 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
const tx1 = sale1.body?.data?.id;
const before = await api('GET', `/v1/finance/journals?source_id=${tx1}`, null, token);
const saleJournal = (before.body?.data ?? []).find((j) => j.journalType === 'sale');
log('sale posted a sale journal', !!saleJournal, saleJournal ? `id=${saleJournal.id}` : 'missing');

const v1 = await api('POST', `/v1/pos/transactions/${tx1}/void`, { reason: 'cashier mistake' }, token);
log('void returned 200', v1.status === 200, `status=${v1.status}`);
log('status flipped to voided', v1.body?.data?.status === 'voided', `status=${v1.body?.data?.status}`);

const after = await api('GET', `/v1/finance/journals?source_id=${tx1}`, null, token);
const reversing = (after.body?.data ?? []).find((j) => j.journalType === 'reversing');
log('reversing journal exists', !!reversing, reversing ? `id=${reversing.id}` : 'missing');
log('reversing journal balanced (Dr = Cr)',
    reversing && close(reversing.totalDebit, reversing.totalCredit),
    reversing ? `D=${reversing.totalDebit} C=${reversing.totalCredit}` : '');
log('reversing mirrors the sale (Dr = sale Cr)',
    reversing && saleJournal && close(reversing.totalDebit, saleJournal.totalCredit),
    reversing && saleJournal ? `rev.D=${reversing.totalDebit} sale.C=${saleJournal.totalCredit}` : '');

// Drill into lines: every sale debit becomes a reversal credit and vice-versa.
if (reversing) {
  const d = await api('GET', `/v1/finance/journals/${reversing.id}`, null, token);
  const lines = d.body?.data?.lines ?? [];
  const totalD = lines.reduce((s, l) => s + Number(l.debit), 0);
  const totalC = lines.reduce((s, l) => s + Number(l.credit), 0);
  log(`reversing has ${lines.length} mirrored lines, balanced`,
      lines.length >= 3 && close(totalD, totalC),
      `D=${totalD} C=${totalC}`);
}

// ──────────────────────────────────────────────────────────────────────────
// Case 2: void restores recipe-consumed stock
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: void restores ingredient stock ---');
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;
await api('POST', '/v1/inventory/stock-movements', {
  warehouse_id: wh.id, ingredient_id: ing.id, qty_change: '1000', movement_type: 'opening'
}, token);
const units = (await api('GET', '/v1/master/units', null, token)).body.data;
const gram = units.find((u) => u.code === 'g');
await api('POST', '/v1/inventory/recipes', {
  product_id: product.id, yield_qty: '1', yield_unit_id: gram.id,
  ingredients: [{ ingredient_id: ing.id, qty: '150', unit_id: gram.id }]
}, token);

const sale2 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id, warehouse_id: wh.id,
  items: [{ product_id: product.id, qty: '2' }],          // −300 g
  payment: { method: 'cash', amount: '100000' }
}, token);
const tx2 = sale2.body?.data?.id;
const mid = await api('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token);
log('stock dropped 1000 → 700 after sale',
    close(mid.body?.data?.[0]?.qtyOnHand, 700),
    `qtyOnHand=${mid.body?.data?.[0]?.qtyOnHand}`);

await api('POST', `/v1/pos/transactions/${tx2}/void`, { reason: 'abandoned' }, token);
const restored = await api('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token);
log('stock restored 700 → 1000 after void',
    close(restored.body?.data?.[0]?.qtyOnHand, 1000),
    `qtyOnHand=${restored.body?.data?.[0]?.qtyOnHand}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: re-void rejected (terminal)
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: re-voiding is rejected ---');
const reVoid = await api('POST', `/v1/pos/transactions/${tx1}/void`, {}, token);
log('second void rejected with 400', reVoid.status === 400, `status=${reVoid.status}`);
log('error code = VALIDATION', reVoid.body?.error?.code === 'VALIDATION',
    `code=${reVoid.body?.error?.code}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: cash-drawer movements
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: cash-drawer movements ---');
const payOut = await api('POST', `/v1/pos/shifts/${shift.id}/cash-movements`,
  { type: 'pay_out', amount: '30000', reason: 'buy ice' }, token);
log('pay_out recorded (201)', payOut.status === 201, `status=${payOut.status}`);
log('movement type = pay_out', payOut.body?.data?.type === 'pay_out',
    `type=${payOut.body?.data?.type}`);
const badType = await api('POST', `/v1/pos/shifts/${shift.id}/cash-movements`,
  { type: 'withdrawal', amount: '1' }, token);
log('invalid type rejected with 400', badType.status === 400, `status=${badType.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: Z-report + close
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: Z-report reconciliation + close ---');
// tx1 (case 1) and tx2 (case 2) were both voided → excluded from the drawer.
// Add one clean cash sale so the Z-report has live revenue to reconcile.
await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }              // exact, no change
}, token);
// expected = 100000 float + 50000 cash − 0 change + 0 in − 30000 out − 0 drop
const z = await api('GET', `/v1/pos/shifts/${shift.id}/z-report`, null, token);
log('z-report 200', z.status === 200, `status=${z.status}`);
const r = z.body?.data ?? {};
log('openingFloat = 100000', close(r.openingFloat, 100000), `=${r.openingFloat}`);
log('cashReceived = 50000 (2 voided sales excluded)', close(r.cashReceived, 50000),
    `=${r.cashReceived}`);
log('payOut = 30000', close(r.payOut, 30000), `=${r.payOut}`);
log('expectedCash = 120000', close(r.expectedCash, 120000), `=${r.expectedCash}`);
log('transactionCount = 1 (2 voided not counted)', r.transactionCount === 1,
    `=${r.transactionCount}`);

const closed = await api('POST', `/v1/pos/shifts/${shift.id}/close`,
  { cash_counted: '120000' }, token);
log('shift close 200', closed.status === 200, `status=${closed.status}`);
log('variance = 0 on exact count', close(closed.body?.data?.variance, 0),
    `variance=${closed.body?.data?.variance}`);
log('cashExpected persisted = 120000', close(closed.body?.data?.cashExpected, 120000),
    `cashExpected=${closed.body?.data?.cashExpected}`);

console.log(failures === 0
  ? '\n✓ void + shift reconciliation end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
