// Inventory procurement smoke (TECHNICAL_DESIGN §8.6 / §10.2 / §10.4).
//
// What the UI surfaces after this script runs:
//   • /inventory/balances     → on-hand reflects GRN + opname adjustments
//   • /inventory/ingredients  → weighted_avg_cost blends across receipts
//   • /finance/journals       → 'purchase' journal (Dr 1-1500 + Dr 1-1900;
//                               Cr 2-1000) AND 'adjustment' journal (opname)
//
// Cases:
//   1. GRN (cod, no ppn) moves stock + sets WAC to unit cost
//   2. Second GRN at a different cost blends WAC ((q1*c1+q2*c2)/(q1+q2))
//   3. GRN (net, ppn=11) posts a balanced purchase journal w/ PPN masukan
//   4. Reject GRN with no lines
//   5. Opname: count 10 short → −variance, loss journal Dr 6-1900 / Cr 1-1500
//   6. Opname cancel leaves balances untouched
//
// Run: API=http://localhost:4000 node scripts/smoke-procurement.mjs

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
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(62)} ${hint}`);
};
const close = (a, b, eps = 0.5) => Math.abs(Number(a) - Number(b)) <= eps;

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Procurement demo', plan: 'pro' }, token);
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;
log('tenant + outlet + warehouse + ingredient ready', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: GRN cod, no PPN — moves stock + sets WAC = unit_cost
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: GRN (cod, no ppn) ---');
const g1 = await api('POST', '/v1/inventory/goods-receipts', {
  supplier_name: 'PT Susu',
  terms: 'cod',
  lines: [{ ingredient_id: ing.id, warehouse_id: wh.id, qty: '100', unit_cost: '5000' }]
}, token);
log('GRN 201', g1.status === 201, `status=${g1.status}`);
log('total = 500000', close(g1.body?.data?.total, 500000), `total=${g1.body?.data?.total}`);
log('returned line has movementId', !!g1.body?.data?.lines?.[0]?.movementId, '');

const bal1 = await api('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token);
log('balance = 100 after GRN', close(bal1.body?.data?.[0]?.qtyOnHand, 100),
    `qtyOnHand=${bal1.body?.data?.[0]?.qtyOnHand}`);

const ingList1 = await api('GET', '/v1/inventory/ingredients', null, token);
const row1 = (ingList1.body?.data ?? []).find((i) => i.id === ing.id);
log('weighted_avg_cost = 5000', close(row1?.weightedAvgCost, 5000),
    `wac=${row1?.weightedAvgCost}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: blend WAC
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: WAC blends (100@5000 + 100@7000 → 6000) ---');
await api('POST', '/v1/inventory/goods-receipts', {
  terms: 'cod',
  lines: [{ ingredient_id: ing.id, warehouse_id: wh.id, qty: '100', unit_cost: '7000' }]
}, token);
const ingList2 = await api('GET', '/v1/inventory/ingredients', null, token);
const row2 = (ingList2.body?.data ?? []).find((i) => i.id === ing.id);
log('WAC = 6000 after second receipt', close(row2?.weightedAvgCost, 6000),
    `wac=${row2?.weightedAvgCost}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: purchase journal w/ PPN masukan (net terms)
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: GRN net terms with ppn_pct=11 ---');
const flour = (await api('POST', '/v1/inventory/ingredients',
  { sku: `FLR-${idGen().slice(-6)}`, name: 'Flour' }, token)).body.data;
const g3 = await api('POST', '/v1/inventory/goods-receipts', {
  terms: 'net', ppn_pct: '11',
  lines: [{ ingredient_id: flour.id, warehouse_id: wh.id, qty: '10', unit_cost: '10000' }]
}, token);
log('GRN net 201', g3.status === 201, `status=${g3.status}`);
log('ppn = 11000', close(g3.body?.data?.ppnAmount, 11000), `ppn=${g3.body?.data?.ppnAmount}`);
log('total = 111000', close(g3.body?.data?.total, 111000), `total=${g3.body?.data?.total}`);

const j3 = await api('GET', `/v1/finance/journals?source_id=${g3.body?.data?.id}`, null, token);
const journal3 = (j3.body?.data ?? []).find((j) => j.journalType === 'purchase');
log('purchase journal exists', !!journal3, journal3 ? `id=${journal3.id}` : 'missing');
log('purchase journal balanced (D = C = 111000)',
    journal3 && close(journal3.totalDebit, 111000) && close(journal3.totalCredit, 111000),
    journal3 ? `D=${journal3.totalDebit} C=${journal3.totalCredit}` : '');

if (journal3) {
  const detail = await api('GET', `/v1/finance/journals/${journal3.id}`, null, token);
  const coa = (await api('GET', '/v1/finance/chart-of-accounts', null, token)).body?.data ?? [];
  const codeById = new Map(coa.map((a) => [a.id, a.code]));
  const lines = detail.body?.data?.lines ?? [];
  const has = (code, side) =>
    lines.some((l) => codeById.get(l.accountId) === code && Number(l[side]) > 0);
  log('Dr 1-1500 Persediaan present', has('1-1500', 'debit'));
  log('Dr 1-1900 PPN Masukan present', has('1-1900', 'debit'));
  log('Cr 2-1000 Hutang Usaha present', has('2-1000', 'credit'));
}

// ──────────────────────────────────────────────────────────────────────────
// Case 4: validation — empty lines rejected
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: empty lines rejected ---');
const g4 = await api('POST', '/v1/inventory/goods-receipts',
  { terms: 'cod', lines: [] }, token);
log('rejected 400', g4.status === 400, `status=${g4.status}`);
log('VALIDATION code', g4.body?.error?.code === 'VALIDATION', `code=${g4.body?.error?.code}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: Opname — count short → loss journal
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: opname short by 10g → loss journal ---');
// Flour has WAC=10000 from case 3, qty 10. Count 0 → variance −10, loss 100000.
const session = (await api('POST', '/v1/inventory/opname/sessions',
  { warehouse_id: wh.id, ingredient_ids: [flour.id] }, token)).body.data;
log('opname session opened', !!session?.id, session ? `id=${session.id}` : 'missing');

await api('POST', `/v1/inventory/opname/sessions/${session.id}/counts`, {
  counts: [{ ingredient_id: flour.id, qty_counted: '0' }]
}, token);
const commit = await api('POST', `/v1/inventory/opname/sessions/${session.id}/commit`, {}, token);
log('opname commit 200', commit.status === 200, `status=${commit.status}`);
log('status = committed', commit.body?.data?.status === 'committed',
    `status=${commit.body?.data?.status}`);
log('variance_value = −100000',
    close(commit.body?.data?.varianceValue, -100000),
    `varianceValue=${commit.body?.data?.varianceValue}`);

const balAfter = await api('GET', `/v1/inventory/stock-balances?ingredient_id=${flour.id}`, null, token);
log('flour balance now 0', close(balAfter.body?.data?.[0]?.qtyOnHand, 0),
    `qtyOnHand=${balAfter.body?.data?.[0]?.qtyOnHand}`);

const j5 = await api('GET', `/v1/finance/journals?source_id=${session.id}`, null, token);
const journal5 = (j5.body?.data ?? []).find((j) => j.journalType === 'adjustment');
log('adjustment journal exists',
    !!journal5 && close(journal5.totalDebit, 100000) && close(journal5.totalDebit, journal5.totalCredit),
    journal5 ? `D=${journal5.totalDebit} C=${journal5.totalCredit}` : 'missing');

// ──────────────────────────────────────────────────────────────────────────
// Case 6: opname cancel leaves balances untouched
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 6: opname cancel ---');
const sessionB = (await api('POST', '/v1/inventory/opname/sessions',
  { warehouse_id: wh.id, ingredient_ids: [ing.id] }, token)).body.data;
const balBefore = (await api('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token))
  .body?.data?.[0]?.qtyOnHand;
const cancel = await api('POST', `/v1/inventory/opname/sessions/${sessionB.id}/cancel`, {}, token);
log('cancel 200', cancel.status === 200, `status=${cancel.status}`);
log('status = cancelled', cancel.body?.data?.status === 'cancelled',
    `status=${cancel.body?.data?.status}`);
const balPost = (await api('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token))
  .body?.data?.[0]?.qtyOnHand;
log('balance unchanged after cancel',
    close(balBefore, balPost),
    `before=${balBefore} after=${balPost}`);

console.log(failures === 0
  ? '\n✓ procurement (GRN + opname) end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
