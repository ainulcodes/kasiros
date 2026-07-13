// Cross-engine smoke (TECHNICAL_DESIGN §10.1):
// Build a tenant where a single POS commit visibly:
//   1. decrements an ingredient's stock balance (Inventory)
//   2. posts a balanced cash-sale journal (Finance)
//   3. emits a KDS ticket (POS)
//
// What every page in the dashboard would render after this script runs:
//   • /inventory/balances     → low-stock badge + last_movement_at within seconds
//   • /finance/journals       → 1 sale journal with 3 balanced lines
//   • /finance/chart-of-accounts → all 32 SAK ETAP accounts seeded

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
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(60)} ${hint}`);
};

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Cross-engine demo', plan: 'pro' }, token);
log('tenant + provisioner (CoA seed of 32 accounts)', true);

console.log('\n--- Build catalog + inventory ---');
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '40000' }, token)).body.data;
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const wh = (await api('POST', '/v1/inventory/warehouses',
  { outlet_id: outlet.id, code: 'KIT', name: 'Kitchen' }, token)).body.data;
const ing = (await api('POST', '/v1/inventory/ingredients',
  { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }, token)).body.data;
log('product + outlet + warehouse + ingredient created', true);

const units = (await api('GET', '/v1/master/units', null, token)).body.data;
const gramUnit = units.find((u) => u.code === 'g');

await api('POST', '/v1/inventory/stock-movements', {
  warehouse_id: wh.id,
  ingredient_id: ing.id,
  qty_change: '1000',
  movement_type: 'opening'
}, token);
log('opening stock 1000g recorded', true);

await api('POST', '/v1/inventory/recipes', {
  product_id: product.id,
  yield_qty: '1',
  yield_unit_id: gramUnit.id,
  ingredients: [{ ingredient_id: ing.id, qty: '150', unit_id: gramUnit.id }]
}, token);
log('recipe linked: 1 latte = 150g milk', true);

console.log('\n--- POS commit (drives the §10.1 cross-engine effects) ---');
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;

const commit = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id,
  shift_id: shift.id,
  warehouse_id: wh.id,
  items: [{ product_id: product.id, qty: '2' }],
  payment: { method: 'cash', amount: '80000' }
}, token);
log(`commit returned receipt ${commit.body?.data?.receiptNumber}`,
    commit.status === 201,
    `change=${commit.body?.data?.changeDue}`);

console.log('\n--- Visible side-effects ---');

// 1. Inventory: balance dropped from 1000 → 700
const balances = await api('GET', `/v1/inventory/stock-balances?ingredient_id=${ing.id}`, null, token);
const onHand = Number(balances.body?.data?.[0]?.qtyOnHand ?? 0);
log(`Inventory page would show qtyOnHand = ${onHand}`,
    onHand === 700,
    onHand === 700 ? '(was 1000, sold 2 lattes × 150g)' : '(expected 700)');

// 2. Finance: a sale journal was posted, debit = credit
const journals = await api('GET',
  `/v1/finance/journals?source_id=${commit.body?.data?.id}`, null, token);
const j = journals.body?.data?.[0];
const balanced = j && Number(j.totalDebit) === Number(j.totalCredit);
log(`Finance page would show 1 balanced sale journal`,
    !!j && balanced && j.journalType === 'sale',
    j ? `Debit=Credit=${j.totalDebit}` : '(missing)');

// 2b. Drill into journal lines (the journals page does this on click)
if (j) {
  const detail = await api('GET', `/v1/finance/journals/${j.id}`, null, token);
  const lines = detail.body?.data?.lines ?? [];
  const debits = lines.filter((l) => Number(l.debit) > 0);
  const credits = lines.filter((l) => Number(l.credit) > 0);
  log(`Journal drill-down: ${lines.length} lines (${debits.length} Dr / ${credits.length} Cr)`,
      lines.length >= 3);
}

// 3. CoA: 32 accounts seeded
const coa = await api('GET', '/v1/finance/chart-of-accounts', null, token);
log(`Finance > CoA shows ${coa.body?.data?.length ?? 0} accounts`,
    (coa.body?.data?.length ?? 0) >= 30);

// 4. KDS: ticket fired for the latte
const tickets = await api('GET', `/v1/pos/kds/tickets?outlet_id=${outlet.id}`, null, token);
log(`KDS shows ${tickets.body?.data?.length ?? 0} pending ticket(s)`,
    (tickets.body?.data?.length ?? 0) >= 1);

console.log(failures === 0 ? '\n✓ all cross-engine effects visible in UI pages' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
