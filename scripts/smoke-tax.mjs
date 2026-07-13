// Tax / PPN engine smoke (TECHNICAL_DESIGN §9.9).
//
// What the UI surfaces after this script:
//   • /finance/tax  → PPN keluaran + masukan + net payable for the period
//                     · invoice list with one row per source document
//                     · "Download CSV" button emits DJP FK rows
//
// Cases:
//   1. Summary returns expected PPN keluaran for a single sale
//   2. Adding a GRN with PPN masukan flips net to refundable
//   3. Invoice list shows one row per source doc, correctly directioned
//   4. e-Faktur CSV emits FK header + one row per output sale; rejects
//      missing year+month
//
// Run: API=http://localhost:4000 node scripts/smoke-tax.mjs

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
      : text,
    headers: Object.fromEntries(res.headers.entries())
  };
}

let failures = 0;
const log = (label, ok, hint = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(62)} ${hint}`);
};
const close = (a, b, eps = 1) => Math.abs(Number(a) - Number(b)) <= eps;

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });
const today = new Date();
const year = String(today.getUTCFullYear());
const month = String(today.getUTCMonth() + 1);

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Tax demo', plan: 'pro' }, token);
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;
await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('one cash sale (DPP ~45045, PPN ~4955)', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: summary after only output PPN
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: summary after one output sale ---');
const s1 = await api('GET', `/v1/finance/tax/ppn/summary?year=${year}&month=${month}`, null, token);
log('summary 200', s1.status === 200, `status=${s1.status}`);
log('output PPN ~ 4955', close(s1.body?.data?.output_ppn, 4954.95),
    `output_ppn=${s1.body?.data?.output_ppn}`);
log('input PPN = 0', close(s1.body?.data?.input_ppn, 0),
    `input_ppn=${s1.body?.data?.input_ppn}`);
log('status = payable', s1.body?.data?.status === 'payable',
    `status=${s1.body?.data?.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: add a GRN with PPN masukan; net flips refundable
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: add PPN masukan → net refundable ---');
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;
await api('POST', '/v1/inventory/goods-receipts', {
  terms: 'net', ppn_pct: '11',
  lines: [{ ingredient_id: ing.id, warehouse_id: wh.id, qty: '100', unit_cost: '1000' }]
}, token);
const s2 = await api('GET', `/v1/finance/tax/ppn/summary?year=${year}&month=${month}`, null, token);
log('input PPN = 11000', close(s2.body?.data?.input_ppn, 11000), `input_ppn=${s2.body?.data?.input_ppn}`);
log('net_payable < 0', Number(s2.body?.data?.net_payable) < 0,
    `net_payable=${s2.body?.data?.net_payable}`);
log('status = refundable', s2.body?.data?.status === 'refundable',
    `status=${s2.body?.data?.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: invoice list groups one row per source doc + direction
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: invoice list directioned ---');
const inv = await api('GET',
  `/v1/finance/tax/ppn/invoices?year=${year}&month=${month}`, null, token);
log('invoices 200', inv.status === 200, `status=${inv.status}`);
const invs = inv.body?.data?.invoices ?? [];
const outs = invs.filter((i) => i.direction === 'output');
const ins = invs.filter((i) => i.direction === 'input');
log('1 output invoice', outs.length === 1, `count=${outs.length}`);
log('1 input invoice', ins.length === 1, `count=${ins.length}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: e-Faktur CSV export
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: e-faktur CSV export ---');
const csv = await api('GET',
  `/v1/finance/tax/exports/efaktur.csv?year=${year}&month=${month}`, null, token, false);
log('CSV 200', csv.status === 200, `status=${csv.status}`);
log('content-type = text/csv',
    (csv.headers['content-type'] ?? '').includes('text/csv'),
    `ct=${csv.headers['content-type']}`);
log('x-kasiros-efaktur-rows = 1', csv.headers['x-kasiros-efaktur-rows'] === '1',
    `rows=${csv.headers['x-kasiros-efaktur-rows']}`);
const lines = (csv.body ?? '').trim().split('\n');
log('CSV has header + 1 row', lines.length === 2, `lines=${lines.length}`);
log('header starts FK,KD_JENIS_TRANSAKSI',
    lines[0]?.startsWith('FK,KD_JENIS_TRANSAKSI'),
    `header=${lines[0]?.slice(0, 30)}...`);

const bad = await api('GET', `/v1/finance/tax/exports/efaktur.csv`, null, token);
log('export without year+month → 400', bad.status === 400, `status=${bad.status}`);

console.log(failures === 0
  ? '\n✓ PPN reports + e-faktur export end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
