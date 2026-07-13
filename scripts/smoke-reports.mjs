// Smoke for /v1/pos/reports/sales — drives the dashboard SalesSummaryCard.
// Creates 3 sales of varying products, 1 partial refund, and verifies:
//   - gross_revenue = sum of grand_total
//   - tx_count counts all paid + refunded
//   - refund_total reflects the refund
//   - net_revenue = gross − refunds
//   - top_products ranked by revenue, includes qty + tx_count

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
  const s = createHmac('sha256', SECRET)
    .update(d)
    .digest('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return `${d}.${s}`;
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

let fail = 0;
const log = (l, ok, h = '') => {
  if (!ok) fail += 1;
  console.log(`${ok ? '✓' : '✗'} ${l.padEnd(60)} ${h}`);
};

const tid = `T_${idGen()}`;
const owner = `U_${idGen()}`;
const tok = jwt({ sub: owner, tid, rol: ['OWNER'], out: [] });
await api('POST', '/v1/admin/tenants', { name: 'Reports smoke', plan: 'pro' }, tok);

const outlet = (await api('POST', '/v1/pos/outlets', { code: `OUT-${idGen().slice(-4)}`, name: 'Demo' }, tok)).body.data;
const shift = (await api('POST', '/v1/pos/shifts:open', { outlet_id: outlet.id, opening_float: '100000' }, tok)).body.data;

// Create 3 products with distinct prices.
const products = [];
for (const [name, price] of [['Latte', '40000'], ['Espresso', '25000'], ['Croissant', '18000']]) {
  const p = await api('POST', '/v1/master/products', { name, base_price: price }, tok);
  products.push({ id: p.body.data.id, name, price });
}

// Commit 3 sales: 2× Latte, 1× Espresso + 1× Latte, 1× Croissant
const commits = [];
commits.push(
  (await api(
    'POST',
    '/v1/pos/transactions:commit',
    {
      outlet_id: outlet.id,
      shift_id: shift.id,
      items: [{ product_id: products[0].id, qty: '2' }],
      payment: { method: 'cash', amount: '80000' }
    },
    tok
  )).body.data
);
commits.push(
  (await api(
    'POST',
    '/v1/pos/transactions:commit',
    {
      outlet_id: outlet.id,
      shift_id: shift.id,
      items: [{ product_id: products[1].id, qty: '1' }, { product_id: products[0].id, qty: '1' }],
      payment: { method: 'cash', amount: '70000' }
    },
    tok
  )).body.data
);
commits.push(
  (await api(
    'POST',
    '/v1/pos/transactions:commit',
    {
      outlet_id: outlet.id,
      shift_id: shift.id,
      items: [{ product_id: products[2].id, qty: '1' }],
      payment: { method: 'cash', amount: '20000' }
    },
    tok
  )).body.data
);

// Refund 1 Croissant fully.
const tx3Detail = (await api('GET', `/v1/pos/transactions/${commits[2].id}`, null, tok)).body.data;
const croissantItem = tx3Detail.items.find((i) => i.productId === products[2].id);
await api(
  'POST',
  `/v1/pos/transactions/${commits[2].id}/refund`,
  { items: [{ transaction_item_id: croissantItem.id, qty: '1' }] },
  tok
);

console.log('--- GET /v1/pos/reports/sales (today) ---');
const r = await api('GET', '/v1/pos/reports/sales', null, tok);
const data = r.body?.data;
log('endpoint returns 200', r.status === 200);
log(`tx_count = 3 (3 commits)`, data.tx_count === 3, `→ ${data.tx_count}`);
log(`gross_revenue = 80000 + 65000 + 18000 = 163000`,
  Number(data.gross_revenue) === 163000, `→ ${data.gross_revenue}`);
log(`refund_count = 1, refund_total = 18000`,
  data.refund_count === 1 && Number(data.refund_total) === 18000,
  `→ count=${data.refund_count} total=${data.refund_total}`);
log(`net_revenue = 163000 − 18000 = 145000`,
  Number(data.net_revenue) === 145000, `→ ${data.net_revenue}`);
log(`avg_ticket = gross / tx_count = 54333.33…`,
  Math.abs(Number(data.avg_ticket) - 163000 / 3) < 0.01,
  `→ ${data.avg_ticket}`);

console.log('\n--- Top products ranked by revenue ---');
log('3 products in top list', data.top_products.length === 3, `→ ${data.top_products.length}`);
log(`#1 Latte (3× × 40000 = 120000)`,
  data.top_products[0].name === 'Latte' &&
  Number(data.top_products[0].revenue) === 120000 &&
  Number(data.top_products[0].qty_sold) === 3,
  `→ ${data.top_products[0].name} qty=${data.top_products[0].qty_sold} revenue=${data.top_products[0].revenue}`);
log(`#2 Espresso (1× × 25000 = 25000)`,
  data.top_products[1].name === 'Espresso' &&
  Number(data.top_products[1].revenue) === 25000,
  `→ ${data.top_products[1].name}`);
log(`#3 Croissant (1× × 18000 = 18000)`,
  data.top_products[2].name === 'Croissant' &&
  Number(data.top_products[2].revenue) === 18000,
  `→ ${data.top_products[2].name}`);

console.log('\n--- Outlet filter ---');
const filtered = await api(
  'GET',
  `/v1/pos/reports/sales?outlet_id=${outlet.id}`,
  null,
  tok
);
log('filter by outlet matches when there\'s only one outlet',
  Number(filtered.body.data.gross_revenue) === Number(data.gross_revenue));
const otherOutletId = `OUT_NONE_${idGen().slice(-4)}`;
const empty = await api('GET', `/v1/pos/reports/sales?outlet_id=${otherOutletId}`, null, tok);
log('unknown outlet → zero revenue',
  Number(empty.body.data.gross_revenue) === 0 && empty.body.data.tx_count === 0);

console.log('\n--- Date filter ---');
const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
const yest = await api('GET', `/v1/pos/reports/sales?date=${yesterday}`, null, tok);
log('yesterday → zero revenue',
  Number(yest.body.data.gross_revenue) === 0 && yest.body.data.tx_count === 0);

console.log(fail === 0 ? '\n✓ sales summary aggregates match underlying data' : `\n✗ ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
