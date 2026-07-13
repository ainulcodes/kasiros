// Split-payment + service charge + discount smoke (TECHNICAL_DESIGN §10.1 +
// PRD §3.3). Verifies the POS commit pipeline accepts a `payments[]` array of
// mixed methods, applies an outlet/override service charge, applies a flat
// discount, and posts a balanced journal with the right contra-revenue lines.
//
// What the UI surfaces after this script runs:
//   • /pos                       → multi-row payments editor + totals breakdown
//   • /pos/transactions/:id      → Totals card shows service charge + discount
//   • /finance/journals/:id      → 4-1200 (Cr) and 4-1300 (Dr) lines present
//
// Cases:
//   1. Cash + QRIS split summing exactly to grand_total
//   2. Service charge override (10%) + flat discount; journal balanced w/ 4-1200 Cr + 4-1300 Dr
//   3. Overpayment across two methods → changeDue correct
//   4. Reject when sum(payments) < grand_total
//   5. Reject when discount > subtotal
//
// Run: API=http://localhost:4000 node scripts/smoke-split-payment.mjs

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
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(64)} ${hint}`);
};

// Tolerance for IDR rounding (decimal(18,4) → JS number).
const close = (a, b, eps = 0.5) => Math.abs(Number(a) - Number(b)) <= eps;

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap tenant ---');
await api('POST', '/v1/admin/tenants', { name: 'Split-payment demo', plan: 'pro' }, token);

const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;
log('product + outlet + shift ready', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: cash + qris split, exact sum
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: cash + QRIS split (exact) ---');
const c1 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  items: [{ product_id: product.id, qty: '2' }],            // 2 × 50000 = 100000 incl. tax
  payments: [
    { method: 'cash', amount: '40000' },
    { method: 'qris', amount: '60000' }
  ]
}, token);
log('split commit succeeded (201)', c1.status === 201, `status=${c1.status}`);
log('returns payments[] of length 2',
    Array.isArray(c1.body?.data?.payments) && c1.body.data.payments.length === 2,
    `len=${c1.body?.data?.payments?.length}`);
const c1Methods = (c1.body?.data?.payments ?? []).map((p) => p.method).sort().join(',');
log('payments contain cash + qris methods', c1Methods === 'cash,qris', `methods=${c1Methods}`);
log('changeDue is 0 (exact)',
    close(c1.body?.data?.changeDue, 0),
    `changeDue=${c1.body?.data?.changeDue}`);
log('grandTotal = 100000', close(c1.body?.data?.grandTotal, 100000),
    `grandTotal=${c1.body?.data?.grandTotal}`);

// Verify the journal collapsed cash+qris into a single Dr cash line (or two
// lines summing to grand_total — both are acceptable per current mapping).
const j1 = await api('GET', `/v1/finance/journals?source_id=${c1.body?.data?.id}`, null, token);
const j1Row = j1.body?.data?.[0];
log('case 1 posted a sale journal',
    !!j1Row && j1Row.journalType === 'sale',
    j1Row ? `id=${j1Row.id}` : 'missing');
log('case 1 journal is balanced (Dr = Cr)',
    j1Row && close(j1Row.totalDebit, j1Row.totalCredit),
    j1Row ? `D=${j1Row.totalDebit} C=${j1Row.totalCredit}` : '');

// ──────────────────────────────────────────────────────────────────────────
// Case 2: service charge override 10% + 10000 discount; check 4-1200 / 4-1300
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: service_charge_pct=10 + discount_amount=10000 ---');
// 1 × 50000 incl. 11% tax →
//   tax = 50000 - 50000/1.11 ≈ 4954.9550
//   subtotal_excl = 45045.0450
//   service = 4504.5045
//   discount = 10000
//   grand = 45045.0450 + 4504.5045 - 10000 + 4954.9550 ≈ 44504.5045
// Overpay by 0.50 so we don't trip the fractional-cent floor in the validator.
const c2 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],
  payments: [{ method: 'cash', amount: '44505' }],
  service_charge_pct: '10',
  discount_amount: '10000'
}, token);
log('case 2 commit succeeded', c2.status === 201, `status=${c2.status}`);
const tx2 = c2.body?.data;
log('serviceCharge ≈ 4504.50',
    tx2 && close(tx2.serviceCharge, 4504.50, 1),
    `serviceCharge=${tx2?.serviceCharge}`);
log('discountTotal = 10000',
    tx2 && close(tx2.discountTotal, 10000),
    `discountTotal=${tx2?.discountTotal}`);
log('grandTotal ≈ 44504.50',
    tx2 && close(tx2.grandTotal, 44504.50, 1),
    `grandTotal=${tx2?.grandTotal}`);
log('changeDue ≈ 0.50 (overpaid)',
    tx2 && close(tx2.changeDue, 0.50, 0.5),
    `changeDue=${tx2?.changeDue}`);

// Build accountId → code map so we can assert on CoA codes.
const coa = (await api('GET', '/v1/finance/chart-of-accounts', null, token)).body?.data ?? [];
const codeByAccountId = new Map(coa.map((a) => [a.id, a.code]));

const j2 = await api('GET', `/v1/finance/journals?source_id=${tx2?.id}`, null, token);
const j2Row = j2.body?.data?.[0];
const detail2 = j2Row ? await api('GET', `/v1/finance/journals/${j2Row.id}`, null, token) : null;
const lines2 = detail2?.body?.data?.lines ?? [];
const findLine = (lines, code, side) =>
  lines.find((l) => codeByAccountId.get(l.accountId) === code && Number(l[side]) > 0);
log('case 2 journal has Cr 4-1200 (Pendapatan service charge)',
    !!findLine(lines2, '4-1200', 'credit'),
    findLine(lines2, '4-1200', 'credit') ? `Cr=${findLine(lines2, '4-1200', 'credit').credit}` : 'missing');
log('case 2 journal has Dr 4-1300 (Diskon penjualan)',
    !!findLine(lines2, '4-1300', 'debit'),
    findLine(lines2, '4-1300', 'debit') ? `Dr=${findLine(lines2, '4-1300', 'debit').debit}` : 'missing');
const totalD2 = lines2.reduce((s, l) => s + Number(l.debit), 0);
const totalC2 = lines2.reduce((s, l) => s + Number(l.credit), 0);
log('case 2 journal lines balanced (Dr = Cr)',
    close(totalD2, totalC2, 1),
    `D=${totalD2.toFixed(2)} C=${totalC2.toFixed(2)}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: overpayment across two methods → changeDue correct
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: overpayment across two methods ---');
const c3 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],            // 50000
  payments: [
    { method: 'qris', amount: '30000' },
    { method: 'cash', amount: '30000' }                     // pays 60000 → change 10000
  ]
}, token);
log('case 3 commit succeeded', c3.status === 201, `status=${c3.status}`);
log('case 3 changeDue = 10000',
    close(c3.body?.data?.changeDue, 10000),
    `changeDue=${c3.body?.data?.changeDue}`);
log('case 3 paidTotal = 60000',
    close(c3.body?.data?.paidTotal, 60000),
    `paidTotal=${c3.body?.data?.paidTotal}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: insufficient payment is rejected
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: insufficient payment is rejected ---');
const c4 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  items: [{ product_id: product.id, qty: '2' }],            // 100000 due
  payments: [
    { method: 'cash', amount: '40000' },
    { method: 'qris', amount: '50000' }                     // only 90000
  ]
}, token);
log('case 4 rejected with 400', c4.status === 400, `status=${c4.status}`);
log('case 4 error code = VALIDATION',
    c4.body?.error?.code === 'VALIDATION',
    `code=${c4.body?.error?.code}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: discount > subtotal is rejected
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: discount exceeding subtotal is rejected ---');
const c5 = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],            // subtotal_excl ≈ 45045
  payments: [{ method: 'cash', amount: '1' }],
  discount_amount: '999999'
}, token);
log('case 5 rejected with 400', c5.status === 400, `status=${c5.status}`);
log('case 5 error code = VALIDATION',
    c5.body?.error?.code === 'VALIDATION',
    `code=${c5.body?.error?.code}`);

console.log(failures === 0
  ? '\n✓ split-payment + service-charge + discount end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
