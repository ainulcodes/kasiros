import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

describe('RLS isolation', () => {
  it("a tenant cannot see another tenant's products", async () => {
    const app = await getApp();
    const a = await bootstrapTenant('OWNER');
    const b = await bootstrapTenant('OWNER');

    const create = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${a.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Secret', sku: `RLS-${idGen().slice(-6)}`, base_price: '1000' }
    });
    expect(create.statusCode).toBe(201);

    const listFromB = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${b.token}` }
    });
    expect(listFromB.statusCode).toBe(200);
    expect(listFromB.json().data).toHaveLength(0);

    const listFromA = await app.inject({
      method: 'GET',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${a.token}` }
    });
    expect(listFromA.json().data.length).toBeGreaterThanOrEqual(1);
  });
});
