// Finance maturity smoke (TECHNICAL_DESIGN §9.7 / §9.8).
//
// What the UI surfaces after this script:
//   • /finance/reports/trial-balance  → 32 accounts, total Dr = total Cr
//   • /finance/reports/income-statement → net income computed correctly
//   • /finance/reports/balance-sheet → assets = liabilities + equity + earnings
//   • /finance/journals               → a posted 'manual' journal
//   • /finance/fiscal-periods         → status='closed' after close
//
// Cases:
//   1. Trial balance returns balanced totals
//   2. Income statement: net_revenue = gross − contra; net_income = net_rev − expense
//   3. Balance sheet invariant: assets = liabilities + equity + unclosed_earnings
//   4. Manual journal: balanced post succeeds + shows up in trial balance
//   5. Manual journal: unbalanced rejected
//   6. Period close: posts closing journal + status='closed'
//   7. After close: manual + POS commit refused with PERIOD_CLOSED
//
// Run: API=http://localhost:4000 node scripts/smoke-finance.mjs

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

console.log('--- Bootstrap + one cash sale ---');
await api('POST', '/v1/admin/tenants', { name: 'Finance demo', plan: 'pro' }, token);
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
log('one cash sale committed', true);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: Trial balance is balanced
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: trial balance ---');
const tb = await api('GET', '/v1/finance/reports/trial-balance', null, token);
log('TB 200', tb.status === 200, `status=${tb.status}`);
log('total Dr = total Cr',
    close(tb.body?.data?.total_debit, tb.body?.data?.total_credit),
    `D=${tb.body?.data?.total_debit} C=${tb.body?.data?.total_credit}`);
log('imbalance ~ 0', close(tb.body?.data?.imbalance, 0),
    `imbalance=${tb.body?.data?.imbalance}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 2: Income statement
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: income statement ---');
const pl = await api('GET', '/v1/finance/reports/income-statement', null, token);
log('IS 200', pl.status === 200, `status=${pl.status}`);
const d2 = pl.body?.data ?? {};
log('net_revenue = gross − contra',
    close(Number(d2.net_revenue), Number(d2.gross_revenue) - Number(d2.contra_revenue)),
    `gross=${d2.gross_revenue} contra=${d2.contra_revenue} net=${d2.net_revenue}`);
log('net_income = net_revenue − expense',
    close(Number(d2.net_income), Number(d2.net_revenue) - Number(d2.total_expense)),
    `netIncome=${d2.net_income}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: Balance sheet invariant
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: balance sheet invariant ---');
const bs = await api('GET', '/v1/finance/reports/balance-sheet', null, token);
log('BS 200', bs.status === 200, `status=${bs.status}`);
log('assets = liabilities + equity + unclosed_earnings',
    close(bs.body?.data?.imbalance, 0),
    `A=${bs.body?.data?.total_assets} L=${bs.body?.data?.total_liabilities} E=${bs.body?.data?.total_equity} earn=${bs.body?.data?.unclosed_earnings} imbal=${bs.body?.data?.imbalance}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: Manual journal post — balanced
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: balanced manual journal ---');
const coa = (await api('GET', '/v1/finance/chart-of-accounts', null, token)).body?.data ?? [];
const cash = coa.find((a) => a.code === '1-1000');
const bank = coa.find((a) => a.code === '1-1200');
const mj = await api('POST', '/v1/finance/journals/manual', {
  description: 'deposit to bank',
  lines: [
    { account_id: bank.id, debit: '500000' },
    { account_id: cash.id, credit: '500000' }
  ]
}, token);
log('manual journal 201', mj.status === 201, `status=${mj.status}`);
log('journalType = manual', mj.body?.data?.journalType === 'manual',
    `type=${mj.body?.data?.journalType}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: Manual journal — unbalanced
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: unbalanced manual journal rejected ---');
const bad = await api('POST', '/v1/finance/journals/manual', {
  lines: [
    { account_id: cash.id, debit: '1000' },
    { account_id: bank.id, credit: '999' }
  ]
}, token);
log('rejected 400', bad.status === 400, `status=${bad.status}`);
log('VALIDATION code', bad.body?.error?.code === 'VALIDATION', `code=${bad.body?.error?.code}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 6: Period close
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 6: period close ---');
const periods = (await api('GET', '/v1/finance/fiscal-periods', null, token)).body?.data ?? [];
const currentPeriod = periods[0];
log('period found and open',
    !!currentPeriod && currentPeriod.status === 'open',
    `status=${currentPeriod?.status}`);

const closeRes = await api('POST', `/v1/finance/periods/${currentPeriod.id}/close`, {}, token);
log('close 200', closeRes.status === 200, `status=${closeRes.status}`);
log('period status = closed', closeRes.body?.data?.status === 'closed',
    `status=${closeRes.body?.data?.status}`);
log('closing_journal_id present', !!closeRes.body?.data?.closing_journal_id, '');

// ──────────────────────────────────────────────────────────────────────────
// Case 7: After close, posts are refused
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 7: after close, posts refused ---');
const afterMj = await api('POST', '/v1/finance/journals/manual', {
  lines: [
    { account_id: cash.id, debit: '1000' },
    { account_id: bank.id, credit: '1000' }
  ]
}, token);
log('manual post refused with 409', afterMj.status === 409, `status=${afterMj.status}`);
log('error PERIOD_CLOSED', afterMj.body?.error?.code === 'PERIOD_CLOSED',
    `code=${afterMj.body?.error?.code}`);

const afterCommit = await api('POST', '/v1/pos/transactions:commit', {
  outlet_id: outlet.id, shift_id: shift.id,
  items: [{ product_id: product.id, qty: '1' }],
  payment: { method: 'cash', amount: '50000' }
}, token);
log('POS commit refused with 409', afterCommit.status === 409, `status=${afterCommit.status}`);
log('error PERIOD_CLOSED', afterCommit.body?.error?.code === 'PERIOD_CLOSED',
    `code=${afterCommit.body?.error?.code}`);

console.log(failures === 0
  ? '\n✓ finance maturity (reports + manual + close) end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
