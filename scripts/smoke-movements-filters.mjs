// Smoke for the movements page filters (ingredient + warehouse + types + date range).
//
// Seeds two warehouses, two ingredients, several movement types, then exercises
// each filter combination against GET /v1/inventory/stock-movements.

import { createHmac, randomBytes } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:4000';
const SECRET = process.env.JWT_SECRET ?? 'changeme';
const idGen = () =>
  Date.now().toString(36).toUpperCase().padStart(10, '0') +
  randomBytes(8).toString('hex').toUpperCase().slice(0, 16);
const b64url = (s) =>
  Buffer.from(s).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
function jwt(c) {
  const h = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const n = Math.floor(Date.now() / 1000);
  const p = b64url(JSON.stringify({ iat: n, exp: n + 600, ...c }));
  const d = `${h}.${p}`;
  const s = createHmac('sha256', SECRET).update(d).digest('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return `${d}.${s}`;
}
async function api(m, p, b, t) {
  const headers = { authorization: `Bearer ${t}` };
  if (b) headers['content-type'] = 'application/json';
  if (m !== 'GET') headers['idempotency-key'] = idGen();
  const res = await fetch(`${API}${p}`, { method: m, headers, body: b ? JSON.stringify(b) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}

let fail = 0;
const log = (l, ok, h = '') => {
  if (!ok) fail += 1;
  console.log(`${ok ? '✓' : '✗'} ${l.padEnd(60)} ${h}`);
};

const tid = `T_${idGen()}`;
const tok = jwt({ sub: `U_${idGen()}`, tid, rol: ['OWNER'], out: [] });
await api('POST', '/v1/admin/tenants', { name: 'Filters smoke', plan: 'pro' }, tok);

const outlet = (await api('POST', '/v1/pos/outlets', { code: `OUT-${idGen().slice(-4)}`, name: 'Demo' }, tok)).body.data;
const whA = (await api('POST', '/v1/inventory/warehouses', { outlet_id: outlet.id, code: 'WA', name: 'Kitchen A' }, tok)).body.data;
const whB = (await api('POST', '/v1/inventory/warehouses', { outlet_id: outlet.id, code: 'WB', name: 'Kitchen B' }, tok)).body.data;
const ingMilk  = (await api('POST', '/v1/inventory/ingredients', { sku: `SUSU-${idGen().slice(-6)}`, name: 'Susu' }, tok)).body.data;
const ingSugar = (await api('POST', '/v1/inventory/ingredients', { sku: `GULA-${idGen().slice(-6)}`, name: 'Gula' }, tok)).body.data;

// Seed: 4 movements across the two warehouses + ingredients + types.
const seed = [
  { warehouse_id: whA.id, ingredient_id: ingMilk.id,  qty_change: '500',  movement_type: 'opening' },
  { warehouse_id: whA.id, ingredient_id: ingSugar.id, qty_change: '200',  movement_type: 'opening' },
  { warehouse_id: whA.id, ingredient_id: ingMilk.id,  qty_change: '-30',  movement_type: 'adj_minus' },
  { warehouse_id: whB.id, ingredient_id: ingMilk.id,  qty_change: '100',  movement_type: 'in_manual' }
];
for (const m of seed) await api('POST', '/v1/inventory/stock-movements', m, tok);

console.log('--- No filters → all 4 movements ---');
const all = await api('GET', '/v1/inventory/stock-movements', null, tok);
log('returns 4 rows', all.body.data.length === 4, `→ ${all.body.data.length}`);

console.log('\n--- Filter by warehouse ---');
const onlyA = await api('GET', `/v1/inventory/stock-movements?warehouse_id=${whA.id}`, null, tok);
log(`warehouse A → 3 rows (whA only)`,
  onlyA.body.data.length === 3 && onlyA.body.data.every((r) => r.warehouseId === whA.id),
  `→ ${onlyA.body.data.length}`);

console.log('\n--- Filter by ingredient ---');
const onlyMilk = await api('GET', `/v1/inventory/stock-movements?ingredient_id=${ingMilk.id}`, null, tok);
log(`milk only → 3 rows`,
  onlyMilk.body.data.length === 3 && onlyMilk.body.data.every((r) => r.ingredientId === ingMilk.id));

console.log('\n--- Filter by movement type (multi) ---');
const adjMinus = await api('GET', '/v1/inventory/stock-movements?types=adj_minus', null, tok);
log('types=adj_minus → 1 row', adjMinus.body.data.length === 1);

const inflows = await api('GET', '/v1/inventory/stock-movements?types=opening,in_manual', null, tok);
log('types=opening,in_manual → 3 rows', inflows.body.data.length === 3);

console.log('\n--- Combined: warehouse + ingredient + type ---');
const combined = await api(
  'GET',
  `/v1/inventory/stock-movements?warehouse_id=${whA.id}&ingredient_id=${ingMilk.id}&types=adj_minus`,
  null,
  tok
);
log('whA + milk + adj_minus → 1 row', combined.body.data.length === 1);

console.log('\n--- Date filter ---');
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
const todayOnly = await api('GET', `/v1/inventory/stock-movements?from=${today}&to=${today}`, null, tok);
log('today (from=to=today) → 4 rows', todayOnly.body.data.length === 4);

const yest = await api('GET', `/v1/inventory/stock-movements?from=${yesterday}&to=${yesterday}`, null, tok);
log('yesterday only → 0 rows', yest.body.data.length === 0);

console.log(fail === 0 ? '\n✓ movement filters work end-to-end' : `\n✗ ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
