import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Customer master + the wiring into POS commit and the e-Faktur CSV export.

describe('Master — Customers', () => {
  it('creates a customer with NPWP and lists it back', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');

    const create = await app.inject({
      method: 'POST',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        name: 'PT Mitra Sejahtera',
        npwp: '01.234.567.8-901.000',
        is_pkp: true,
        address: 'Jl. Sudirman No. 1, Jakarta'
      }
    });
    expect(create.statusCode).toBe(201);
    expect(create.json().data.npwp).toBe('012345678901000'); // punctuation stripped

    const list = await app.inject({
      method: 'GET',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0].name).toBe('PT Mitra Sejahtera');
    expect(list.json().data[0].isPkp).toBe(true);
  });

  it('rejects invalid NPWP length', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Bad', npwp: '12345' }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('rejects PKP=true without NPWP', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PKP no NPWP', is_pkp: true }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('soft-deletes — past references survive, new lookups skip it', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const c = await app.inject({
      method: 'POST',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Temp' }
    });
    const id = c.json().data.id;

    await app.inject({
      method: 'DELETE',
      url: `/v1/master/customers/${id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });

    const list = await app.inject({
      method: 'GET',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.json().data.find((x: { id: string }) => x.id === id)).toBeUndefined();

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/master/customers/${id}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(detail.statusCode).toBe(404);
  });
});

describe('POS commit + e-Faktur CSV: customer attachment', () => {
  it('attaching a customer at POS fills NPWP / NAMA / ALAMAT in e-Faktur CSV', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');

    const customer = await app.inject({
      method: 'POST',
      url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        name: 'CV Konsumen Tertib',
        npwp: '012345678901000',
        is_pkp: true,
        address: 'Jl. Merdeka 12, Bandung'
      }
    });
    const customerId = customer.json().data.id;

    const outlet = await app.inject({
      method: 'POST',
      url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
    });
    const shift = await app.inject({
      method: 'POST',
      url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outlet.json().data.id, opening_float: '0' }
    });
    const product = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });

    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id,
        shift_id: shift.json().data.id,
        customer_id: customerId,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(commit.statusCode).toBe(201);
    expect(commit.json().data.customerId).toBe(customerId);

    const today = new Date();
    const year = String(today.getUTCFullYear());
    const month = String(today.getUTCMonth() + 1);
    const csvRes = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/exports/efaktur.csv?year=${year}&month=${month}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(csvRes.statusCode).toBe(200);
    const csv = csvRes.body as string;
    // NPWP, NAMA, ALAMAT_LENGKAP populated from customer (positions 7, 8, 9 in FK).
    expect(csv).toContain('012345678901000');
    expect(csv).toContain('CV Konsumen Tertib');
    expect(csv).toContain('Jl. Merdeka 12, Bandung');
  });

  it('rejects an unknown customer_id at commit', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const outlet = await app.inject({
      method: 'POST',
      url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
    });
    const shift = await app.inject({
      method: 'POST',
      url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outlet.json().data.id, opening_float: '0' }
    });
    const product = await app.inject({
      method: 'POST',
      url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });
    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id,
        shift_id: shift.json().data.id,
        customer_id: 'CUST_NOT_REAL',
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(commit.statusCode).toBe(400);
    expect(commit.json().error.code).toBe('VALIDATION');
  });
});
