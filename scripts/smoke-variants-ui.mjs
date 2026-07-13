// Smoke for the variant generator UI:
//   - GET /v1/master/products/:id returns full doc (groups + variants)
//   - POST /v1/master/products/:id/attribute-groups (UI's "Add group" form)
//   - POST /v1/master/products/:id/variants/generate (UI's "Generate" button)
//   - Cartesian limit (256) is enforced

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
await api('POST', '/v1/admin/tenants', { name: 'Variant demo', plan: 'pro' }, token);

const product = (await api('POST', '/v1/master/products',
  { name: 'Coffee', sku: `COF-${idGen().slice(-6)}`, base_price: '40000' }, token)).body.data;
log('product created', !!product.id);

console.log('\n--- Detail endpoint returns full doc with empty groups + variants ---');
const detailEmpty = await api('GET', `/v1/master/products/${product.id}`, null, token);
log('GET /:id includes attribute_groups[] and variants[]',
    detailEmpty.body?.data?.attribute_groups?.length === 0 &&
    detailEmpty.body?.data?.variants?.length === 0);

console.log('\n--- Add 2 attribute groups (Size: 3 values, Temperature: 2 values) ---');
await api('POST', `/v1/master/products/${product.id}/attribute-groups`, {
  name: 'Size',
  values: [{ name: 'Small' }, { name: 'Medium' }, { name: 'Large' }]
}, token);
await api('POST', `/v1/master/products/${product.id}/attribute-groups`, {
  name: 'Temperature',
  values: [{ name: 'Hot' }, { name: 'Iced' }]
}, token);

const detailAfter = await api('GET', `/v1/master/products/${product.id}`, null, token);
const groups = detailAfter.body?.data?.attribute_groups ?? [];
log('detail now shows 2 groups with values',
    groups.length === 2 &&
    groups[0].values.length + groups[1].values.length === 5);

console.log('\n--- Generate variants (cartesian = 3 × 2 = 6) ---');
const gen = await api('POST', `/v1/master/products/${product.id}/variants/generate`, {
  groups: groups.map((g) => ({
    group_id: g.id,
    value_ids: g.values.filter((v) => v.isActive).map((v) => v.id)
  }))
}, token);
log('first generate returns 6 created',
    gen.status === 201 && gen.body?.data?.created === 6 && gen.body?.data?.skipped === 0);

const detailWithVariants = await api('GET', `/v1/master/products/${product.id}`, null, token);
const variants = detailWithVariants.body?.data?.variants ?? [];
log('detail returns 6 variants with attr_signatures',
    variants.length === 6 && variants.every((v) => v.attrSignature && v.sku));

console.log('\n--- Idempotent re-generate (UI re-clicks Generate) ---');
const reGen = await api('POST', `/v1/master/products/${product.id}/variants/generate`, {
  groups: groups.map((g) => ({
    group_id: g.id,
    value_ids: g.values.filter((v) => v.isActive).map((v) => v.id)
  }))
}, token);
log('re-generate returns 0 created + 6 skipped',
    reGen.status === 201 && reGen.body?.data?.created === 0 && reGen.body?.data?.skipped === 6);

console.log('\n--- Over-limit rejection (17 × 17 = 289 > 256) ---');
const big = (await api('POST', '/v1/master/products',
  { name: 'BigProduct', sku: `BIG-${idGen().slice(-6)}`, base_price: '0' }, token)).body.data;

const mkGroup = async (name, count) =>
  (await api('POST', `/v1/master/products/${big.id}/attribute-groups`, {
    name,
    values: Array.from({ length: count }, (_, i) => ({ name: `${name}-${i}` }))
  }, token)).body.data;

const a = await mkGroup('A', 17);
const b = await mkGroup('B', 17);
const overLimit = await api('POST', `/v1/master/products/${big.id}/variants/generate`, {
  groups: [
    { group_id: a.group.id, value_ids: a.values.map((v) => v.id) },
    { group_id: b.group.id, value_ids: b.values.map((v) => v.id) }
  ]
}, token);
log('17 × 17 = 289 → 422 VARIANT_LIMIT_EXCEEDED',
    overLimit.status === 422 && overLimit.body?.error?.code === 'VARIANT_LIMIT_EXCEEDED');

console.log(failures === 0 ? '\n✓ variant generator UI flow passes' : `\n✗ ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
