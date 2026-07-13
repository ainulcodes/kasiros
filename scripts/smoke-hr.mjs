// HR + Payroll engine smoke (TECHNICAL_DESIGN §9.10 / §9.11).
//
// What the UI surfaces after this script:
//   • /hr/employees    → 2 employees hired
//   • /hr/payroll      → period 2025-01 in 'run' state
//   • /hr/payroll/:id  → per-employee slip with PPh + BPJS breakdown
//   • /finance/journals → payroll journal balanced
//
// Run: API=http://localhost:4000 node scripts/smoke-hr.mjs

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
const close = (a, b, eps = 1) => Math.abs(Number(a) - Number(b)) <= eps;

const tenantId = `T_${idGen()}`;
const token = mintJwt({ sub: `U_${idGen()}`, tid: tenantId, rol: ['OWNER'], out: [] });

console.log('--- Bootstrap (enterprise = hr enabled) ---');
await api('POST', '/v1/admin/tenants', { name: 'HR demo', plan: 'enterprise' }, token);

// ──────────────────────────────────────────────────────────────────────────
// Case 1: PTKP table available
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 1: PTKP statuses ---');
const ptkp = await api('GET', '/v1/hr/ptkp-statuses', null, token);
log('PTKP table 200', ptkp.status === 200);
log('contains TK/0 + K/3', ptkp.body?.data?.some((p) => p.code === 'TK/0') && ptkp.body?.data?.some((p) => p.code === 'K/3'));

// ──────────────────────────────────────────────────────────────────────────
// Case 2: hire two employees, different PTKP
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 2: hire employees ---');
const junior = await api('POST', '/v1/hr/employees', {
  name: 'Andi Junior', ptkp_status: 'TK/0', basic_salary: '5000000'
}, token);
const senior = await api('POST', '/v1/hr/employees', {
  name: 'Budi Senior', ptkp_status: 'K/2', basic_salary: '15000000'
}, token);
log('junior 201', junior.status === 201);
log('senior 201', senior.status === 201);

const bad = await api('POST', '/v1/hr/employees', { name: 'X', ptkp_status: 'BAD' }, token);
log('invalid PTKP rejected', bad.status === 400);

// ──────────────────────────────────────────────────────────────────────────
// Case 3: open period + run payroll
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 3: open period + run payroll ---');
const period = await api('POST', '/v1/hr/payroll/periods', { year: 2025, month: 1 }, token);
log('period created', period.status === 201);
const periodId = period.body?.data?.id;

const run = await api('POST', `/v1/hr/payroll/periods/${periodId}/run`, {}, token);
log('run 201', run.status === 201, `status=${run.status}`);
log('totalGross = 20,000,000', close(run.body?.data?.totalGross, 20_000_000),
    `totalGross=${run.body?.data?.totalGross}`);
log('totalPph21 > 0', Number(run.body?.data?.totalPph21) > 0);
log('totalBpjsEmployer > 0', Number(run.body?.data?.totalBpjsEmployer) > 0);
log('journalId attached', !!run.body?.data?.journalId);

// ──────────────────────────────────────────────────────────────────────────
// Case 4: journal is balanced
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 4: payroll journal balanced ---');
const journal = await api('GET', `/v1/finance/journals/${run.body.data.journalId}`, null, token);
log('journal 200', journal.status === 200);
log('journalType = payroll', journal.body?.data?.journalType === 'payroll');
log('Dr = Cr', close(journal.body?.data?.totalDebit, journal.body?.data?.totalCredit),
    `D=${journal.body?.data?.totalDebit} C=${journal.body?.data?.totalCredit}`);

// Dr side = gross + employer BPJS
const expectedDebit = Number(run.body.data.totalGross) + Number(run.body.data.totalBpjsEmployer);
log('Dr = gross + employer BPJS', close(journal.body?.data?.totalDebit, expectedDebit),
    `expected=${expectedDebit}`);

// ──────────────────────────────────────────────────────────────────────────
// Case 5: re-run refused
// ──────────────────────────────────────────────────────────────────────────
console.log('\n--- Case 5: re-run refused ---');
const second = await api('POST', `/v1/hr/payroll/periods/${periodId}/run`, {}, token);
log('second run rejected', second.status === 400, `status=${second.status}`);

console.log(failures === 0
  ? '\n✓ HR + payroll end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
