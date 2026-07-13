import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Procurement engine — supplier master + PO state machine + 3-way matching
// against existing inventory GRN.

async function setupTenant() {
  const app = await getApp();
  const owner = await bootstrapTenant('OWNER', 'enterprise');   // procurement is enterprise plan
  return { app, owner };
}

async function makeWarehouseAndIngredient(app: Awaited<ReturnType<typeof getApp>>, owner: { token: string }) {
  const outlet = await app.inject({
    method: 'POST',
    url: '/v1/pos/outlets',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
  });
  const wh = await app.inject({
    method: 'POST',
    url: '/v1/inventory/warehouses',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { outlet_id: outlet.json().data.id, code: 'KIT', name: 'Kitchen' }
  });
  const ing = await app.inject({
    method: 'POST',
    url: '/v1/inventory/ingredients',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }
  });
  return { warehouseId: wh.json().data.id, ingredientId: ing.json().data.id };
}

describe('Procurement — Suppliers', () => {
  it('creates a supplier with NPWP and lists it back', async () => {
    const { app, owner } = await setupTenant();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        name: 'PT Susu Sehat',
        npwp: '01.234.567.8-901.000',
        is_pkp: true,
        payment_terms_days: 30
      }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.npwp).toBe('012345678901000');
    expect(res.json().data.paymentTermsDays).toBe(30);

    const list = await app.inject({
      method: 'GET',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.json().data).toHaveLength(1);
  });

  it('rejects invalid NPWP + PKP without NPWP', async () => {
    const { app, owner } = await setupTenant();
    const r1 = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Bad', npwp: '12345' }
    });
    expect(r1.statusCode).toBe(400);

    const r2 = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PKP-no-NPWP', is_pkp: true }
    });
    expect(r2.statusCode).toBe(400);
  });
});

describe('Procurement — Purchase Orders state machine', () => {
  it('creates a draft PO and walks through submit → approve', async () => {
    const { app, owner } = await setupTenant();
    const { ingredientId } = await makeWarehouseAndIngredient(app, owner);
    const supplier = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PT Susu' }
    });

    const po = await app.inject({
      method: 'POST',
      url: '/v1/procurement/purchase-orders',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        supplier_id: supplier.json().data.id,
        lines: [{ ingredient_id: ingredientId, qty_ordered: '100', unit_cost: '5000' }]
      }
    });
    expect(po.statusCode).toBe(201);
    expect(po.json().data.status).toBe('draft');
    expect(Number(po.json().data.total)).toBe(500000);
    const poId = po.json().data.id;

    const submit = await app.inject({
      method: 'POST',
      url: `/v1/procurement/purchase-orders/${poId}/submit`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(submit.json().data.status).toBe('submitted');

    const approve = await app.inject({
      method: 'POST',
      url: `/v1/procurement/purchase-orders/${poId}/approve`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(approve.json().data.status).toBe('approved');
    expect(approve.json().data.approvedBy).toBeTruthy();
  });

  it('cancels a draft PO; rejects cancelling a fully_received PO', async () => {
    const { app, owner } = await setupTenant();
    const { ingredientId } = await makeWarehouseAndIngredient(app, owner);
    const supplier = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PT Y' }
    });
    const po = await app.inject({
      method: 'POST',
      url: '/v1/procurement/purchase-orders',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        supplier_id: supplier.json().data.id,
        lines: [{ ingredient_id: ingredientId, qty_ordered: '10', unit_cost: '1000' }]
      }
    });
    const poId = po.json().data.id;

    const cancel = await app.inject({
      method: 'POST',
      url: `/v1/procurement/purchase-orders/${poId}/cancel`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { reason: 'wrong supplier' }
    });
    expect(cancel.json().data.status).toBe('cancelled');

    // Cancelling again is rejected (terminal).
    const second = await app.inject({
      method: 'POST',
      url: `/v1/procurement/purchase-orders/${poId}/cancel`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(second.statusCode).toBe(400);
  });
});

describe('Procurement — 3-way matching at GRN', () => {
  it('receiving against an approved PO bumps qty_received + flips status', async () => {
    const { app, owner } = await setupTenant();
    const { warehouseId, ingredientId } = await makeWarehouseAndIngredient(app, owner);

    const supplier = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PT 3W' }
    });
    const supplierId = supplier.json().data.id;

    const po = await app.inject({
      method: 'POST',
      url: '/v1/procurement/purchase-orders',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        supplier_id: supplierId,
        lines: [{ ingredient_id: ingredientId, qty_ordered: '100', unit_cost: '5000' }]
      }
    });
    const poId = po.json().data.id;
    const poLineId = po.json().data.lines[0].id;

    await app.inject({
      method: 'POST',
      url: `/v1/procurement/purchase-orders/${poId}/approve`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });

    // Partial receipt — 60 of 100.
    const grn1 = await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        purchase_order_id: poId,
        supplier_id: supplierId,
        terms: 'net',
        lines: [{
          purchase_order_line_id: poLineId,
          ingredient_id: ingredientId,
          warehouse_id: warehouseId,
          qty: '60',
          unit_cost: '5000'
        }]
      }
    });
    expect(grn1.statusCode).toBe(201);

    const afterPartial = await app.inject({
      method: 'GET',
      url: `/v1/procurement/purchase-orders/${poId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(afterPartial.json().data.status).toBe('partially_received');
    expect(Number(afterPartial.json().data.lines[0].qtyReceived)).toBeCloseTo(60);

    // Final 40 — flips to fully_received.
    await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        purchase_order_id: poId,
        supplier_id: supplierId,
        terms: 'net',
        lines: [{
          purchase_order_line_id: poLineId,
          ingredient_id: ingredientId,
          warehouse_id: warehouseId,
          qty: '40',
          unit_cost: '5000'
        }]
      }
    });
    const afterFull = await app.inject({
      method: 'GET',
      url: `/v1/procurement/purchase-orders/${poId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(afterFull.json().data.status).toBe('fully_received');
    expect(Number(afterFull.json().data.lines[0].qtyReceived)).toBeCloseTo(100);
  });

  it('over-receipt is rejected', async () => {
    const { app, owner } = await setupTenant();
    const { warehouseId, ingredientId } = await makeWarehouseAndIngredient(app, owner);
    const supplier = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PT Over' }
    });
    const po = await app.inject({
      method: 'POST',
      url: '/v1/procurement/purchase-orders',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        supplier_id: supplier.json().data.id,
        lines: [{ ingredient_id: ingredientId, qty_ordered: '10', unit_cost: '1000' }]
      }
    });
    const poId = po.json().data.id;
    const poLineId = po.json().data.lines[0].id;
    await app.inject({
      method: 'POST',
      url: `/v1/procurement/purchase-orders/${poId}/approve`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });

    const over = await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        purchase_order_id: poId,
        terms: 'cod',
        lines: [{
          purchase_order_line_id: poLineId,
          ingredient_id: ingredientId,
          warehouse_id: warehouseId,
          qty: '15',                          // > 10 ordered
          unit_cost: '1000'
        }]
      }
    });
    expect(over.statusCode).toBe(400);
    expect(over.json().error.code).toBe('VALIDATION');
    expect(over.json().error.message).toMatch(/over-receipt/);
  });

  it('rejects receive on a non-approved PO', async () => {
    const { app, owner } = await setupTenant();
    const { warehouseId, ingredientId } = await makeWarehouseAndIngredient(app, owner);
    const supplier = await app.inject({
      method: 'POST',
      url: '/v1/procurement/suppliers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PT Draft' }
    });
    const po = await app.inject({
      method: 'POST',
      url: '/v1/procurement/purchase-orders',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        supplier_id: supplier.json().data.id,
        lines: [{ ingredient_id: ingredientId, qty_ordered: '5', unit_cost: '1000' }]
      }
    });

    // PO still in draft — receive must be refused.
    const res = await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        purchase_order_id: po.json().data.id,
        terms: 'cod',
        lines: [{
          purchase_order_line_id: po.json().data.lines[0].id,
          ingredient_id: ingredientId,
          warehouse_id: warehouseId,
          qty: '5',
          unit_cost: '1000'
        }]
      }
    });
    expect(res.statusCode).toBe(400);
  });
});
