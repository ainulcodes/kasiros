import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

describe('idempotency middleware', () => {
  it('rejects POST without Idempotency-Key', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { name: 'X' }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('replays the cached response on same key + same body', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');

    const key = idGen();
    const sku = `IDEM-${idGen().slice(-6)}`;
    const body = { name: 'Latte', sku, base_price: '35000' };

    const first = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': key },
      payload: body
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': key },
      payload: body
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().data.id).toBe(first.json().data.id);
  });

  it('returns 409 on same key + different body', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');

    const key = idGen();
    const sku = `IDEM-${idGen().slice(-6)}`;
    const first = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': key },
      payload: { name: 'A', sku, base_price: '1000' }
    });
    expect(first.statusCode).toBe(201);

    const conflict = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': key },
      payload: { name: 'DIFFERENT', sku, base_price: '99999' }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
  });
});
