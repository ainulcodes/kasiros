import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen, inviteUser } from './_helpers.js';

describe('permission matrix', () => {
  it('OWNER may write products', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: {
        authorization: `Bearer ${owner.token}`,
        'idempotency-key': idGen()
      },
      payload: { name: 'Latte', sku: 'LAT-001', base_price: '35000' }
    });
    expect(res.statusCode).toBe(201);
  });

  it('KASIR may not write products', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const kasir = await inviteUser(owner, 'KASIR');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: {
        authorization: `Bearer ${kasir.token}`,
        'idempotency-key': idGen()
      },
      payload: { name: 'Latte', sku: 'LAT-002', base_price: '35000' }
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('KASIR may read products', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER');
    const kasir = await inviteUser(owner, 'KASIR');
    const res = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${kasir.token}` }
    });
    expect(res.statusCode).toBe(200);
  });
});
