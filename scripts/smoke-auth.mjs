// Self-hosted auth smoke — end-to-end signup → verify → login → bootstrap.
//
// Uses the API only (no IndexedDB). Drives the same paths the web pages call.
// Reads the verification + reset tokens from the API container's stderr via
// docker logs — that's where ConsoleMailer dumps them in dev.
//
// Run: API=http://localhost:4000 node scripts/smoke-auth.mjs

import { randomBytes } from 'node:crypto';
import { execSync } from 'node:child_process';

const API = process.env.API ?? 'http://localhost:4000';

async function api(method, path, body, headers = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let parsed;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

// Pull the most recent verify/reset URL from `docker compose logs api` since
// the start of the script run.
const startedAt = new Date();
function lastTokenFromLogs(kind /* 'verify' | 'reset' */) {
  const since = startedAt.toISOString();
  const raw = execSync(`docker compose logs api --since "${since}" 2>&1`).toString();
  const re = kind === 'verify' ? /verify-email\?token=([A-Za-z0-9_-]+)/g : /reset-password\?token=([A-Za-z0-9_-]+)/g;
  let match;
  let last;
  while ((match = re.exec(raw)) !== null) last = match[1];
  if (!last) throw new Error(`no ${kind} token in api logs since ${since}`);
  return last;
}

let failures = 0;
const log = (label, ok, hint = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(64)} ${hint}`);
};

const email = `smoke-${randomBytes(4).toString('hex')}@example.com`;
const password = 'correct-horse-battery-staple';

console.log('--- Case 1: signup is anti-enumerating (always 204) ---');
const sig1 = await api('POST', '/v1/auth/signup', { email, password, display_name: 'Smoke Test' });
log('signup 204', sig1.status === 204, `status=${sig1.status}`);
const sig2 = await api('POST', '/v1/auth/signup', { email, password });   // duplicate
log('dup signup 204 (silent)', sig2.status === 204);

console.log('\n--- Case 2: verify email via token from API logs ---');
const verifyToken = lastTokenFromLogs('verify');
const verify = await api('POST', '/v1/auth/email/verify', { token: verifyToken });
log('email verify 204', verify.status === 204);
// Replay rejected.
const verify2 = await api('POST', '/v1/auth/email/verify', { token: verifyToken });
log('verify replay 400', verify2.status === 400);

console.log('\n--- Case 3: login returns JWT + tenants list ---');
const wrong = await api('POST', '/v1/auth/login', { email, password: 'WRONGPASS' });
log('wrong password 401', wrong.status === 401);
const noUser = await api('POST', '/v1/auth/login', { email: 'noone@nowhere.com', password: 'whatever' });
log('unknown user 401 (anti-enum)', noUser.status === 401);
log('same error message either way', wrong.body?.error?.message === noUser.body?.error?.message);

const login = await api('POST', '/v1/auth/login', { email, password });
log('login 200', login.status === 200);
log('returns JWT', !!login.body?.data?.token);
log('email_verified=true', login.body?.data?.user?.email_verified === true);
log('needs_bootstrap=true (fresh user)', login.body?.data?.needs_bootstrap === true);
log('active_tenant_id is T_xxx format', /^T_[A-Z0-9]+$/.test(login.body?.data?.active_tenant_id ?? ''));

console.log('\n--- Case 4: JWT is accepted by protected endpoints ---');
const token = login.body.data.token;
const caps = await api('GET', '/v1/admin/me/capabilities', null,
  { authorization: `Bearer ${token}` });
// 409 = BOOTSTRAP_REQUIRED is the expected response for a not-yet-bootstrapped tenant.
log('caps returned 409 (BOOTSTRAP_REQUIRED)', caps.status === 409, `status=${caps.status}`);

console.log('\n--- Case 5: bootstrap tenant via the existing /admin/tenants ---');
const tenant = await api('POST', '/v1/admin/tenants',
  { name: 'Smoke Test Coffee', plan: 'pro' },
  { authorization: `Bearer ${token}`, 'idempotency-key': randomBytes(8).toString('hex') });
log('tenant 201', tenant.status === 201, `status=${tenant.status}`);

const caps2 = await api('GET', '/v1/admin/me/capabilities', null,
  { authorization: `Bearer ${token}` });
log('caps 200 after bootstrap', caps2.status === 200, `status=${caps2.status}`);
log('caps has engines', (caps2.body?.engines ?? []).length > 0);

console.log('\n--- Case 6: password reset full lifecycle ---');
const reset = await api('POST', '/v1/auth/password-reset/request', { email });
log('reset request 204', reset.status === 204);
const resetToken = lastTokenFromLogs('reset');
const newPw = 'newpassword123';
const confirm = await api('POST', '/v1/auth/password-reset/confirm', { token: resetToken, password: newPw });
log('reset confirm 204', confirm.status === 204);

const oldLogin = await api('POST', '/v1/auth/login', { email, password });
log('old password rejected 401', oldLogin.status === 401);
const newLogin = await api('POST', '/v1/auth/login', { email, password: newPw });
log('new password works 200', newLogin.status === 200);

console.log(failures === 0
  ? '\n✓ self-hosted auth end-to-end OK'
  : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
