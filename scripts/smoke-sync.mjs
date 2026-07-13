// Offline-first sync smoke (TECHNICAL_DESIGN §6.8).
//
// What the UI surfaces after this script:
//   • Sidebar shows green "Online" once drain catches up.
//   • /pos/shifts shows the shift opened via /sync/operations
//   • /pos/transactions shows the tx committed via /sync/operations
//   • A second call with the same client_op_id replays cached responses.
//
// Run: API=http://localhost:4000 node scripts/smoke-sync.mjs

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

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap ---');
await api('POST', '/v1/admin/tenants', { name: 'Sync demo', plan: 'pro' }, token);
const outlet = (await api('POST', '/v1/pos/outlets',
  { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }, token)).body.data;
const product = (await api('POST', '/v1/master/products',
  { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }, token)).body.data;
log('outlet + product ready', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: snapshot bootstraps device with master data
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: /sync/snapshot ---');
const snap = await api('GET', `/v1/pos/sync/snapshot?outlet_id=${outlet.id}`, null, token);
log('snapshot 200', snap.status === 200);
log('snapshot contains outlet', snap.body?.data?.outlet?.id === outlet.id);
log('snapshot contains product', snap.body?.data?.products?.some((p) => p.id === product.id));
log('snapshot has a version', snap.body?.data?.version > 0);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: batch sync — shift.open + transaction.create
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: batch with shift.open ---');
const shiftOpId = `OP_SHIFT_${idGen()}`;
const batch1 = await api('POST', '/v1/pos/sync/operations', {
  device_id: 'DEV_SMOKE',
  ops: [{
    client_op_id: shiftOpId, type: 'shift.open',
    payload: { outlet_id: outlet.id, opening_float: '100000' }
  }]
}, token);
log('batch 200', batch1.status === 200);
log('shift.open ok', batch1.body?.data?.results?.[0]?.status === 'ok');
const shiftId = batch1.body?.data?.results?.[0]?.server_state?.shift_id;

console.log('\n--- Case 3: batch with transaction.create ---');
const txOpId = `OP_TX_${idGen()}`;
const batch2 = await api('POST', '/v1/pos/sync/operations', {
  ops: [{
    client_op_id: txOpId, type: 'transaction.create',
    payload: {
      outlet_id: outlet.id, shift_id: shiftId,
      items: [{ product_id: product.id, qty: '1' }],
      payment: { method: 'cash', amount: '50000' }
    }
  }]
}, token);
const r2 = batch2.body?.data?.results?.[0];
log('transaction.create ok', r2?.status === 'ok', `status=${r2?.status}`);
log('returns receipt number', !!r2?.server_state?.receipt_number,
    `recv=${r2?.server_state?.receipt_number}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: idempotency — same client_op_id returns 'replay'
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: idempotency replay ---');
const replay = await api('POST', '/v1/pos/sync/operations', {
  ops: [{
    client_op_id: txOpId, type: 'transaction.create',
    payload: { outlet_id: outlet.id, shift_id: shiftId, items: [{ product_id: product.id, qty: '1' }],
               payment: { method: 'cash', amount: '50000' } }
  }]
}, token);
log('same op_id returns replay', replay.body?.data?.results?.[0]?.status === 'replay',
    `status=${replay.body?.data?.results?.[0]?.status}`);

// Only 1 transaction actually exists.
const txs = await api('GET', '/v1/pos/transactions', null, token);
log('only 1 tx persisted', txs.body?.data?.length === 1, `count=${txs.body?.data?.length}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: cash_drawer.movement via sync
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: cash_drawer.movement via sync ---');
const cashOp = await api('POST', '/v1/pos/sync/operations', {
  ops: [{
    client_op_id: `OP_CASH_${idGen()}`, type: 'cash_drawer.movement',
    payload: { shift_id: shiftId, type: 'pay_out', amount: '25000', reason: 'buy ice' }
  }]
}, token);
log('cash_drawer.movement ok',
    cashOp.body?.data?.results?.[0]?.status === 'ok',
    `status=${cashOp.body?.data?.results?.[0]?.status}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 6: unsupported op type surfaces as error per-op
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 6: unsupported op type ---');
const bad = await api('POST', '/v1/pos/sync/operations', {
  ops: [{ client_op_id: `OP_BAD_${idGen()}`, type: 'foo.bar', payload: {} }]
}, token);
log('per-op error returned', bad.body?.data?.results?.[0]?.status === 'error',
    `status=${bad.body?.data?.results?.[0]?.status}`);

console.log(failures === 0
  ? '\n✓ offline-first sync end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
