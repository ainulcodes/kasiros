import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Sprint 4 — Inventory basics.
// Tenants need the 'inventory' grant (pro plan or up).

describe('inventory engine — Sprint 4', () => {
  describe('entitlement', () => {
    it('starter plan does not have inventory grant', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER', 'starter');
      const res = await app.inject({
        method: 'GET',
        url: '/v1/inventory/warehouses',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('ENGINE_NOT_ENTITLED');
    });

    it('pro plan grants inventory access', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER', 'pro');
      const res = await app.inject({
        method: 'GET',
        url: '/v1/inventory/warehouses',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(res.statusCode).toBe(200);
    });
  });

  describe('warehouse + ingredient CRUD', () => {
    it('creates a warehouse and an ingredient', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER', 'pro');

      const wh = await app.inject({
        method: 'POST',
        url: '/v1/inventory/warehouses',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { outlet_id: 'OUT_TEST', code: 'MAIN', name: 'Main Storage' }
      });
      expect(wh.statusCode).toBe(201);

      const ing = await app.inject({
        method: 'POST',
        url: '/v1/inventory/ingredients',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { sku: 'BEEF-G', name: 'Daging Sapi' }
      });
      expect(ing.statusCode).toBe(201);
      expect(ing.json().data.name).toBe('Daging Sapi');
    });
  });

  describe('movement + balance invariant', () => {
    it('updates the materialized balance atomically with each movement', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER', 'pro');

      const wh = await app.inject({
        method: 'POST',
        url: '/v1/inventory/warehouses',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { outlet_id: 'OUT_M', code: 'M1', name: 'M1' }
      });
      const warehouseId = wh.json().data.id;

      const ing = await app.inject({
        method: 'POST',
        url: '/v1/inventory/ingredients',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { sku: 'MILK', name: 'Susu' }
      });
      const ingredientId = ing.json().data.id;

      // Opening + adjust + manual out: 1000 + 250 - 75 = 1175
      const moves = [
        { qty: '1000', type: 'opening' },
        { qty: '250', type: 'adj_plus' },
        { qty: '-75', type: 'out_manual' }
      ];
      for (const m of moves) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/inventory/stock-movements',
          headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
          payload: {
            warehouse_id: warehouseId,
            ingredient_id: ingredientId,
            qty_change: m.qty,
            movement_type: m.type
          }
        });
        expect(res.statusCode).toBe(201);
      }

      const balances = await app.inject({
        method: 'GET',
        url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(balances.statusCode).toBe(200);
      const row = balances.json().data[0];
      expect(Number(row.qtyOnHand)).toBe(1175);
    });

    it('reconciliation rebuild yields the same balance', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER', 'pro');

      const wh = await app.inject({
        method: 'POST',
        url: '/v1/inventory/warehouses',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { outlet_id: 'OUT_R', code: 'R1', name: 'R1' }
      });
      const warehouseId = wh.json().data.id;
      const ing = await app.inject({
        method: 'POST',
        url: '/v1/inventory/ingredients',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { sku: 'CHEESE', name: 'Keju' }
      });
      const ingredientId = ing.json().data.id;

      for (const qty of ['100', '50', '-30']) {
        await app.inject({
          method: 'POST',
          url: '/v1/inventory/stock-movements',
          headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
          payload: {
            warehouse_id: warehouseId,
            ingredient_id: ingredientId,
            qty_change: qty,
            movement_type: 'in_manual'
          }
        });
      }

      const before = await app.inject({
        method: 'GET',
        url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
        headers: { authorization: `Bearer ${owner.token}` }
      });
      const beforeQty = Number(before.json().data[0].qtyOnHand);

      // Force a rebuild and confirm balance is the same.
      const rebuild = await app.inject({
        method: 'POST',
        url: '/v1/inventory/stock-balances:rebuild',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
      });
      expect(rebuild.statusCode).toBe(200);

      const after = await app.inject({
        method: 'GET',
        url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(Number(after.json().data[0].qtyOnHand)).toBe(beforeQty);
    });
  });

  describe('recipe', () => {
    it('creates a single-level recipe linking a product to ingredients', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER', 'pro');

      const product = await app.inject({
        method: 'POST',
        url: '/v1/master/products',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { name: 'Burger', sku: `BUR-${idGen().slice(-6)}`, base_price: '50000' }
      });
      const productId = product.json().data.id;

      const ing1 = await app.inject({
        method: 'POST',
        url: '/v1/inventory/ingredients',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { sku: `BEEF-${idGen().slice(-6)}`, name: 'Beef Patty' }
      });
      const ing2 = await app.inject({
        method: 'POST',
        url: '/v1/inventory/ingredients',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { sku: `BUN-${idGen().slice(-6)}`, name: 'Bun' }
      });

      // Resolve the system 'g' unit for ingredient quantities.
      const units = await app.inject({
        method: 'GET',
        url: '/v1/master/units',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      const gramUnit = units.json().data.find((u: { code: string }) => u.code === 'g');

      const recipe = await app.inject({
        method: 'POST',
        url: '/v1/inventory/recipes',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          product_id: productId,
          yield_qty: '1',
          yield_unit_id: gramUnit.id,
          ingredients: [
            { ingredient_id: ing1.json().data.id, qty: '150', unit_id: gramUnit.id, waste_factor_pct: '5' },
            { ingredient_id: ing2.json().data.id, qty: '60', unit_id: gramUnit.id }
          ]
        }
      });
      expect(recipe.statusCode).toBe(201);
      expect(recipe.json().data.ingredients).toHaveLength(2);
    });
  });

  describe('cross-tenant isolation', () => {
    it("a tenant cannot see another tenant's stock movements via balance", async () => {
      const app = await getApp();
      const a = await bootstrapTenant('OWNER', 'pro');
      const b = await bootstrapTenant('OWNER', 'pro');

      const whA = await app.inject({
        method: 'POST',
        url: '/v1/inventory/warehouses',
        headers: { authorization: `Bearer ${a.token}`, 'idempotency-key': idGen() },
        payload: { outlet_id: 'OUT_A', code: 'A1', name: 'A1' }
      });
      const ingA = await app.inject({
        method: 'POST',
        url: '/v1/inventory/ingredients',
        headers: { authorization: `Bearer ${a.token}`, 'idempotency-key': idGen() },
        payload: { sku: 'X', name: 'X' }
      });
      await app.inject({
        method: 'POST',
        url: '/v1/inventory/stock-movements',
        headers: { authorization: `Bearer ${a.token}`, 'idempotency-key': idGen() },
        payload: {
          warehouse_id: whA.json().data.id,
          ingredient_id: ingA.json().data.id,
          qty_change: '1000',
          movement_type: 'opening'
        }
      });

      const balancesB = await app.inject({
        method: 'GET',
        url: '/v1/inventory/stock-balances',
        headers: { authorization: `Bearer ${b.token}` }
      });
      expect(balancesB.statusCode).toBe(200);
      expect(balancesB.json().data).toHaveLength(0);
    });
  });
});
