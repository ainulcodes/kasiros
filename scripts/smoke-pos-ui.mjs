// Browser-equivalent smoke for the POS terminal flow:
// login → onboarding → add product → create outlet → open shift →
// commit transaction (matches what the terminal page POSTs) → KDS shows ticket.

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
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

let failures = 0;
const log = (label, status, expect, hint = '') => {
  const ok = status === expect || (Array.isArray(expect) && expect.includes(status));
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(58)} ${status}  ${hint}`);
};

console.log('--- Web routes (Next.js) ---');
for (const p of ['/login', '/onboarding', '/master/products', '/pos', '/pos/outlets', '/pos/shifts', '/pos/kds']) {
  const r = await fetch(`${WEB}${p}`);
  log(`GET ${p}`, r.status, 200);
}

console.log('\n--- Bootstrap demo tenant ---');
const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

const onboard = await api('POST', '/v1/admin/tenants', { name: 'POS Demo', plan: 'pro' }, token);
log('POST /v1/admin/tenants', onboard.status, 201);

console.log('\n--- Build catalog (master.products) ---');
const product = await api('POST', '/v1/master/products', {
  name: 'Latte',
  sku: `LAT-${idGen().slice(-6)}`,
  base_price: '40000'
}, token);
log('POST /v1/master/products', product.status, 201);

console.log('\n--- Create outlet (the outlets page does this) ---');
const outlet = await api('POST', '/v1/pos/outlets', {
  code: `OUT-${idGen().slice(-4)}`,
  name: 'Demo Outlet'
}, token);
log('POST /v1/pos/outlets', outlet.status, 201);

console.log('\n--- Open shift (the shifts page does this) ---');
const shift = await api('POST', '/v1/pos/shifts:open', {
  outlet_id: outlet.body?.data?.id,
  opening_float: '100000'
}, token);
log('POST /v1/pos/shifts:open', shift.status, 201);

console.log('\n--- Terminal commit (cart of 2 lattes, paid 100k) ---');
const commit = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.body?.data?.id,
  shift_id: shift.body?.data?.id,
  items: [{ product_id: product.body?.data?.id, qty: '2' }],
  payment: { method: 'cash', amount: '100000' }
}, token);
log('POST /v1/pos/transactions:commit', commit.status, 201,
    `→ receipt=${commit.body?.data?.receiptNumber} change=${commit.body?.data?.changeDue}`);

console.log('\n--- KDS view (tickets pending) ---');
const tickets = await api('GET', `/v1/pos/kds/tickets?outlet_id=${outlet.body?.data?.id}`, null, token);
log('GET /v1/pos/kds/tickets', tickets.status, 200,
    `→ ${tickets.body?.data?.length ?? 0} pending`);

const firstTicket = tickets.body?.data?.[0];
if (firstTicket) {
  const trans = await api('POST', `/v1/pos/kds/tickets/${firstTicket.id}/transitions`, { to: 'ready' }, token);
  log('POST /v1/pos/kds/tickets/:id/transitions to=ready', trans.status, 200);
}

console.log(failures === 0 ? '\n✓ all POS UI flow checks passed' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
