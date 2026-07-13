import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Inventory batches + FEFO allocation at POS commit + reverse on void.

async function setup() {
  const app = await getApp();
  const owner = await bootstrapTenant('OWNER', 'pro');
  const outlet = await app.inject({
    method: 'POST', url: '/v1/pos/outlets',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
  });
  const wh = await app.inject({
    method: 'POST', url: '/v1/inventory/warehouses',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { outlet_id: outlet.json().data.id, code: 'KIT', name: 'Kitchen' }
  });
  const ing = await app.inject({
    method: 'POST', url: '/v1/inventory/ingredients',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }
  });
  const units = await app.inject({
    method: 'GET', url: '/v1/master/units',
    headers: { authorization: `Bearer ${owner.token}` }
  });
  const gramUnit = units.json().data.find((u: { code: string }) => u.code === 'g');
  return {
    app, owner,
    outletId: outlet.json().data.id,
    warehouseId: wh.json().data.id,
    ingredientId: ing.json().data.id,
    gramUnitId: gramUnit.id
  };
}

describe('Inventory — Batches + FEFO (§8.4)', () => {
  it('GRN creates a batch with expiry_date; list returns it', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();
    await app.inject({
      method: 'POST', url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{
          ingredient_id: ingredientId, warehouse_id: warehouseId,
          qty: '500', unit_cost: '50',
          expiry_date: '2026-12-31', supplier_lot_no: 'LOT-A'
        }]
      }
    });
    const list = await app.inject({
      method: 'GET',
      url: `/v1/inventory/batches?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0].expiryDate).toBe('2026-12-31');
    expect(list.json().data[0].supplierLotNo).toBe('LOT-A');
    expect(Number(list.json().data[0].qtyRemaining)).toBeCloseTo(500);
  });

  it('FEFO picks oldest expiry first on POS commit', async () => {
    const { app, owner, outletId, warehouseId, ingredientId, gramUnitId } = await setup();
    // GRN #1: 200 expiring 2026-06-30 (older expiry)
    await app.inject({
      method: 'POST', url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{
          ingredient_id: ingredientId, warehouse_id: warehouseId,
          qty: '200', unit_cost: '50',
          expiry_date: '2026-06-30'
        }]
      }
    });
    // GRN #2: 300 expiring 2026-12-31 (newer expiry)
    await app.inject({
      method: 'POST', url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{
          ingredient_id: ingredientId, warehouse_id: warehouseId,
          qty: '300', unit_cost: '60',
          expiry_date: '2026-12-31'
        }]
      }
    });

    const product = await app.inject({
      method: 'POST', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });
    await app.inject({
      method: 'POST', url: '/v1/inventory/recipes',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        product_id: product.json().data.id,
        yield_qty: '1', yield_unit_id: gramUnitId,
        ingredients: [{ ingredient_id: ingredientId, qty: '150', unit_id: gramUnitId }]
      }
    });
    const shift = await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, opening_float: '0' }
    });

    // 1 latte = 150g milk. Earlier-expiring 200g batch should take the hit.
    await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId, shift_id: shift.json().data.id, warehouse_id: warehouseId,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });

    const list = await app.inject({
      method: 'GET', url: `/v1/inventory/batches?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const byExpiry = new Map(list.json().data.map((b: { expiryDate: string; qtyRemaining: string }) => [b.expiryDate, Number(b.qtyRemaining)]));
    // Older expiry (2026-06-30) had 200, consumed 150, should be 50.
    expect(byExpiry.get('2026-06-30')).toBeCloseTo(50);
    // Newer expiry (2026-12-31) untouched.
    expect(byExpiry.get('2026-12-31')).toBeCloseTo(300);
  });

  it('void reverses FEFO allocs — qty returns to the same batches', async () => {
    const { app, owner, outletId, warehouseId, ingredientId, gramUnitId } = await setup();
    await app.inject({
      method: 'POST', url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{
          ingredient_id: ingredientId, warehouse_id: warehouseId,
          qty: '200', unit_cost: '50', expiry_date: '2026-06-30'
        }]
      }
    });
    const product = await app.inject({
      method: 'POST', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });
    await app.inject({
      method: 'POST', url: '/v1/inventory/recipes',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        product_id: product.json().data.id,
        yield_qty: '1', yield_unit_id: gramUnitId,
        ingredients: [{ ingredient_id: ingredientId, qty: '150', unit_id: gramUnitId }]
      }
    });
    const shift = await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, opening_float: '0' }
    });
    const tx = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId, shift_id: shift.json().data.id, warehouse_id: warehouseId,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });

    // After sale: batch should be 50 remaining.
    let list = await app.inject({
      method: 'GET', url: `/v1/inventory/batches?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(list.json().data[0].qtyRemaining)).toBeCloseTo(50);

    // Void → batch should be 200 again.
    await app.inject({
      method: 'POST', url: `/v1/pos/transactions/${tx.json().data.id}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { reason: 'cashier mistake' }
    });
    list = await app.inject({
      method: 'GET', url: `/v1/inventory/batches?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(list.json().data[0].qtyRemaining)).toBeCloseTo(200);
  });

  it('expiring endpoint surfaces batches near expiry', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const far = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
    await app.inject({
      method: 'POST', url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '100', unit_cost: '50', expiry_date: soon }]
      }
    });
    await app.inject({
      method: 'POST', url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '100', unit_cost: '50', expiry_date: far }]
      }
    });
    const res = await app.inject({
      method: 'GET', url: '/v1/inventory/batches/expiring?days=30',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.batches).toHaveLength(1);
    expect(res.json().data.batches[0].expiryDate).toBe(soon);
  });

  it('back-compat: ingredient with no batches still sells (FEFO no-op)', async () => {
    const { app, owner, outletId, warehouseId, ingredientId, gramUnitId } = await setup();
    // Skip GRN — use legacy stock-movements path.
    await app.inject({
      method: 'POST', url: '/v1/inventory/stock-movements',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        warehouse_id: warehouseId, ingredient_id: ingredientId,
        qty_change: '1000', movement_type: 'opening'
      }
    });
    const product = await app.inject({
      method: 'POST', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });
    await app.inject({
      method: 'POST', url: '/v1/inventory/recipes',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        product_id: product.json().data.id,
        yield_qty: '1', yield_unit_id: gramUnitId,
        ingredients: [{ ingredient_id: ingredientId, qty: '150', unit_id: gramUnitId }]
      }
    });
    const shift = await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, opening_float: '0' }
    });
    const commit = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId, shift_id: shift.json().data.id, warehouse_id: warehouseId,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(commit.statusCode).toBe(201);
    // No batches exist; the balance path took care of it.
    const balances = await app.inject({
      method: 'GET', url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(balances.json().data[0].qtyOnHand)).toBeCloseTo(850);
  });
});
