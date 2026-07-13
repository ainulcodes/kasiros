// Procurement engine smoke — supplier master + PO state machine + 3-way match
// at GRN (TECHNICAL_DESIGN §10.2).
//
// What the UI surfaces after this script:
//   • /procurement/suppliers          → 1 supplier
//   • /procurement/purchase-orders    → PO in 'fully_received' after receipt
//   • /procurement/purchase-orders/:id → per-line received vs ordered
//   • /inventory/goods-receipts       → GRN with FK back to supplier + PO
//
// Run: API=http://localhost:4000 node scripts/smoke-procurement-engine.mjs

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

console.log('--- Bootstrap (enterprise plan = procurement enabled) ---');
await api('POST', '/v1/admin/tenants', { name: 'Procurement demo', plan: 'enterprise' }, token);
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;
log('outlet + warehouse + ingredient ready', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: supplier CRUD
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: supplier CRUD ---');
const s = await api('POST', '/v1/procurement/suppliers', {
  name: 'PT Susu Premium',
  npwp: '01.234.567.8-901.000',
  is_pkp: true,
  payment_terms_days: 30,
  address: 'Jl. Industri 12'
}, token);
log('supplier 201', s.status === 201, `status=${s.status}`);
log('NPWP normalized', s.body?.data?.npwp === '012345678901000');
log('payment_terms_days = 30', s.body?.data?.paymentTermsDays === 30);
const supplierId = s.body?.data?.id;

const sList = await api('GET', '/v1/procurement/suppliers', null, token);
log('supplier list contains it', sList.body?.data?.length === 1);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: PO state machine
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: PO state machine (draft → submit → approve) ---');
const po = await api('POST', '/v1/procurement/purchase-orders', {
  supplier_id: supplierId,
  ppn_pct: '11',
  lines: [{ ingredient_id: ing.id, qty_ordered: '100', unit_cost: '5000' }]
}, token);
log('PO created in draft', po.status === 201 && po.body?.data?.status === 'draft',
    `status=${po.body?.data?.status}`);
log('total = subtotal + PPN', close(po.body?.data?.total, 555000),
    `total=${po.body?.data?.total}`);
const poId = po.body?.data?.id;
const poLineId = po.body?.data?.lines?.[0]?.id;

const submit = await api('POST', `/v1/procurement/purchase-orders/${poId}/submit`, {}, token);
log('submit 200 → status=submitted', submit.status === 200 && submit.body?.data?.status === 'submitted',
    `status=${submit.body?.data?.status}`);

const approve = await api('POST', `/v1/procurement/purchase-orders/${poId}/approve`, {}, token);
log('approve 200 → status=approved', approve.status === 200 && approve.body?.data?.status === 'approved',
    `status=${approve.body?.data?.status}`);
log('approvedBy stamped', !!approve.body?.data?.approvedBy);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: 3-way matching at GRN (partial then full)
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: receive against PO ---');
const partial = await api('POST', '/v1/inventory/goods-receipts', {
  purchase_order_id: poId,
  supplier_id: supplierId,
  terms: 'net',
  lines: [{
    purchase_order_line_id: poLineId,
    ingredient_id: ing.id,
    warehouse_id: wh.id,
    qty: '60',
    unit_cost: '5000'
  }]
}, token);
log('partial GRN 201', partial.status === 201, `status=${partial.status}`);

const afterPart = await api('GET', `/v1/procurement/purchase-orders/${poId}`, null, token);
log('PO → partially_received', afterPart.body?.data?.status === 'partially_received',
    `status=${afterPart.body?.data?.status}`);
log('line qtyReceived = 60', close(afterPart.body?.data?.lines?.[0]?.qtyReceived, 60),
    `qtyReceived=${afterPart.body?.data?.lines?.[0]?.qtyReceived}`);

const full = await api('POST', '/v1/inventory/goods-receipts', {
  purchase_order_id: poId,
  supplier_id: supplierId,
  terms: 'net',
  lines: [{
    purchase_order_line_id: poLineId,
    ingredient_id: ing.id,
    warehouse_id: wh.id,
    qty: '40',
    unit_cost: '5000'
  }]
}, token);
log('final GRN 201', full.status === 201);

const afterFull = await api('GET', `/v1/procurement/purchase-orders/${poId}`, null, token);
log('PO → fully_received', afterFull.body?.data?.status === 'fully_received',
    `status=${afterFull.body?.data?.status}`);
log('line qtyReceived = 100', close(afterFull.body?.data?.lines?.[0]?.qtyReceived, 100),
    `qtyReceived=${afterFull.body?.data?.lines?.[0]?.qtyReceived}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: over-receipt is rejected
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: over-receipt rejected ---');
// Make another PO ordered for 10.
const po2 = await api('POST', '/v1/procurement/purchase-orders', {
  supplier_id: supplierId,
  lines: [{ ingredient_id: ing.id, qty_ordered: '10', unit_cost: '1000' }]
}, token);
await api('POST', `/v1/procurement/purchase-orders/${po2.body.data.id}/approve`, {}, token);
const over = await api('POST', '/v1/inventory/goods-receipts', {
  purchase_order_id: po2.body.data.id,
  terms: 'cod',
  lines: [{
    purchase_order_line_id: po2.body.data.lines[0].id,
    ingredient_id: ing.id, warehouse_id: wh.id,
    qty: '15', unit_cost: '1000'
  }]
}, token);
log('over-receipt rejected 400', over.status === 400, `status=${over.status}`);
log('error message mentions over-receipt',
    /over-receipt/.test(over.body?.error?.message ?? ''),
    `msg=${over.body?.error?.message?.slice(0, 40)}…`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: receive against draft PO is refused
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: receive on non-approved PO refused ---');
const po3 = await api('POST', '/v1/procurement/purchase-orders', {
  supplier_id: supplierId,
  lines: [{ ingredient_id: ing.id, qty_ordered: '5', unit_cost: '1000' }]
}, token);
const earlyRecv = await api('POST', '/v1/inventory/goods-receipts', {
  purchase_order_id: po3.body.data.id,
  terms: 'cod',
  lines: [{
    purchase_order_line_id: po3.body.data.lines[0].id,
    ingredient_id: ing.id, warehouse_id: wh.id,
    qty: '5', unit_cost: '1000'
  }]
}, token);
log('rejected 400 (draft)', earlyRecv.status === 400, `status=${earlyRecv.status}`);

console.log(failures === 0
  ? '\n✓ procurement engine end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
