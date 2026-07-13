// Dine-in tables + order_session smoke (TECHNICAL_DESIGN §6.4.2 / §6.4.4).
//
// What the UI surfaces after this script:
//   • /pos/tables           → grid showing the 2 tables with their statuses
//   • /pos/sessions/:id     → bill view with the 2 transactions on table A
//   • /pos                  → cart sidebar's "Table" dropdown lists open ones
//   • /pos/transactions/:id → "Session" badge linking back to the bill
//
// Cases:
//   1. Create + seat + open session
//   2. Commit two transactions against the session; bill aggregates totals
//   3. Reject commit attaching a session at a different outlet
//   4. Release: closes the session; refuses if any open tx (none here, so it succeeds)
//   5. dirty → clean → available
//   6. Reject commit on a closed session
//
// Run: API=http://localhost:4000 node scripts/smoke-tables.mjs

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
await api('POST', '/v1/admin/tenants', { name: 'Tables demo', plan: 'pro' }, token);
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const shift = (await api('POST', '/v1/pos/shifts:open',
  { outlet_id: outlet.id, opening_float: '0' }, token)).body.data;
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;
log('outlet + shift + product ready', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: create + seat
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: create + seat ---');
const t1 = await api('POST', '/v1/pos/tables',
  { outlet_id: outlet.id, code: 'T1', label: 'Window', capacity: 4 }, token);
log('table created', t1.status === 201, `status=${t1.status}`);
log('default status = available', t1.body?.data?.status === 'available',
    `status=${t1.body?.data?.status}`);

const seat = await api('POST', `/v1/pos/tables/${t1.body.data.id}/seat`, { pax: 2 }, token);
log('seat 201', seat.status === 201, `status=${seat.status}`);
log('table → occupied', seat.body?.data?.table?.status === 'occupied');
log('session opened', seat.body?.data?.session?.status === 'open');
const sessionId = seat.body?.data?.session?.id;

// ──────────────────────────────────────────────────────────────────────────
// Case 2: commit 2 transactions on the session; bill aggregates
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: commit txns against session, bill aggregates ---');
for (let i = 0; i < 2; i++) {
  const c = await api('POST', '/v1/pos/transactions:commit', {
    outlet_id: outlet.id, shift_id: shift.id, session_id: sessionId,
    items: [{ product_id: product.id, qty: '1' }],
    payment: { method: 'cash', amount: '50000' }
  }, token);
  log(`commit #${i + 1}`, c.status === 201,
      `status=${c.status} sessionId=${c.body?.data?.sessionId}`);
}
const bill = await api('GET', `/v1/pos/sessions/${sessionId}`, null, token);
log('bill returns 2 transactions', bill.body?.data?.transactions?.length === 2,
    `count=${bill.body?.data?.transactions?.length}`);
log('sessionTotal = 100000', close(bill.body?.data?.sessionTotal, 100000),
    `total=${bill.body?.data?.sessionTotal}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: cross-outlet session attach is rejected
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: cross-outlet session is rejected ---');
const otherOutlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Other' }, token)).body.data;
const badCommit = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: otherOutlet.id, shift_id: shift.id, session_id: sessionId,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('rejected 400', badCommit.status === 400, `status=${badCommit.status}`);
log('error message mentions outlet',
    /different outlet/.test(badCommit.body?.error?.message ?? ''),
    `msg=${badCommit.body?.error?.message?.slice(0, 40)}…`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: release closes the session + marks table dirty
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: release → dirty + session closed ---');
const release = await api('POST', `/v1/pos/tables/${t1.body.data.id}/release`, {}, token);
log('release 200', release.status === 200, `status=${release.status}`);
log('table → dirty', release.body?.data?.status === 'dirty',
    `status=${release.body?.data?.status}`);
log('currentSessionId cleared', release.body?.data?.currentSessionId === null);

const sessionAfter = await api('GET', `/v1/pos/sessions/${sessionId}`, null, token);
log('session → closed', sessionAfter.body?.data?.status === 'closed',
    `status=${sessionAfter.body?.data?.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: dirty → clean → available
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: clean ---');
const cleanRes = await api('POST', `/v1/pos/tables/${t1.body.data.id}/clean`, {}, token);
log('clean 200', cleanRes.status === 200, `status=${cleanRes.status}`);
log('table → available', cleanRes.body?.data?.status === 'available',
    `status=${cleanRes.body?.data?.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 6: commit refused with a closed session
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 6: commit on closed session refused ---');
const refused = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id, session_id: sessionId,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('rejected 400', refused.status === 400, `status=${refused.status}`);
log('VALIDATION code', refused.body?.error?.code === 'VALIDATION',
    `code=${refused.body?.error?.code}`);

console.log(failures === 0
  ? '\n✓ dine-in tables + sessions end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
