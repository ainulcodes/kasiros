import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

describe('master engine — Sprint 3', () => {
  describe('provisioner', () => {
    it('seeds default department, category, tax class on bootstrap', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER');

      const deps = await app.inject({
        method: 'GET',
        url: '/v1/master/departments',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(deps.statusCode).toBe(200);
      expect(deps.json().data.some((d: { name: string }) => d.name === 'Default')).toBe(true);

      const cats = await app.inject({
        method: 'GET',
        url: '/v1/master/categories',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(cats.statusCode).toBe(200);
      expect(cats.json().data.some((c: { name: string }) => c.name === 'Default')).toBe(true);

      const tax = await app.inject({
        method: 'GET',
        url: '/v1/master/tax-classes',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(tax.statusCode).toBe(200);
      expect(tax.json().data.some((t: { isDefault: boolean }) => t.isDefault === true)).toBe(true);
    });

    it('exposes system units (pcs, kg, ml, …)', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER');
      const res = await app.inject({
        method: 'GET',
        url: '/v1/master/units',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(res.statusCode).toBe(200);
      const codes = res.json().data.map((u: { code: string }) => u.code);
      expect(codes).toEqual(expect.arrayContaining(['pcs', 'kg', 'g', 'ml', 'l', 'porsi', 'gelas']));
    });
  });

  describe('product FTS search', () => {
    it('returns products matching websearch query', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER');

      const skus = ['ESP-001', 'LAT-001', 'CAP-001'];
      const names = ['Espresso Doppio', 'Latte Vanilla', 'Cappuccino Classic'];
      for (let i = 0; i < skus.length; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/master/products',
          headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
          payload: { name: names[i], sku: skus[i], base_price: '25000' }
        });
        expect(res.statusCode).toBe(201);
      }

      const search = await app.inject({
        method: 'GET',
        url: '/v1/master/products?q=Latte',
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(search.statusCode).toBe(200);
      const found = search.json().data;
      expect(found.length).toBeGreaterThanOrEqual(1);
      expect(found.some((p: { sku: string }) => p.sku === 'LAT-001')).toBe(true);
      expect(found.every((p: { name: string }) => !p.name.includes('Espresso'))).toBe(true);
    });

    it('matches by SKU as well as name', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER');
      const sku = `UNIQ-${idGen().slice(-8)}`;
      await app.inject({
        method: 'POST',
        url: '/v1/master/products',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { name: 'Some Product', sku, base_price: '10000' }
      });

      const res = await app.inject({
        method: 'GET',
        url: `/v1/master/products?q=${sku}`,
        headers: { authorization: `Bearer ${owner.token}` }
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.some((p: { sku: string }) => p.sku === sku)).toBe(true);
    });
  });

  describe('variant generator', () => {
    it('cartesians attribute values into variants and is idempotent on re-run', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER');

      const create = await app.inject({
        method: 'POST',
        url: '/v1/master/products',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { name: 'Coffee', sku: `COF-${idGen().slice(-6)}`, base_price: '25000' }
      });
      const productId: string = create.json().data.id;

      // Two attribute groups: Size {Small, Medium, Large}, Temperature {Hot, Iced}.
      const sizeGroup = await app.inject({
        method: 'POST',
        url: `/v1/master/products/${productId}/attribute-groups`,
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          name: 'Size',
          values: [{ name: 'Small' }, { name: 'Medium' }, { name: 'Large' }]
        }
      });
      const sizeValues: { id: string }[] = sizeGroup.json().data.values;

      const tempGroup = await app.inject({
        method: 'POST',
        url: `/v1/master/products/${productId}/attribute-groups`,
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          name: 'Temperature',
          values: [{ name: 'Hot' }, { name: 'Iced' }]
        }
      });
      const tempValues: { id: string }[] = tempGroup.json().data.values;

      const gen = await app.inject({
        method: 'POST',
        url: `/v1/master/products/${productId}/variants/generate`,
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          groups: [
            { group_id: sizeGroup.json().data.group.id, value_ids: sizeValues.map((v) => v.id) },
            { group_id: tempGroup.json().data.group.id, value_ids: tempValues.map((v) => v.id) }
          ]
        }
      });
      expect(gen.statusCode).toBe(201);
      expect(gen.json().data.created).toBe(6); // 3 * 2 = 6

      // Re-run: signatures already exist → all skipped, none created.
      const reGen = await app.inject({
        method: 'POST',
        url: `/v1/master/products/${productId}/variants/generate`,
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          groups: [
            { group_id: sizeGroup.json().data.group.id, value_ids: sizeValues.map((v) => v.id) },
            { group_id: tempGroup.json().data.group.id, value_ids: tempValues.map((v) => v.id) }
          ]
        }
      });
      expect(reGen.statusCode).toBe(201);
      expect(reGen.json().data.created).toBe(0);
      expect(reGen.json().data.skipped).toBe(6);
    });

    it('rejects with VARIANT_LIMIT_EXCEEDED when cartesian > 256', async () => {
      const app = await getApp();
      const owner = await bootstrapTenant('OWNER');

      const create = await app.inject({
        method: 'POST',
        url: '/v1/master/products',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: { name: 'BigProduct', sku: `BIG-${idGen().slice(-6)}`, base_price: '0' }
      });
      const productId: string = create.json().data.id;

      // Two groups of 17 values each → 17*17=289, > 256 cap.
      const mkGroup = async (name: string, count: number) => {
        const r = await app.inject({
          method: 'POST',
          url: `/v1/master/products/${productId}/attribute-groups`,
          headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
          payload: {
            name,
            values: Array.from({ length: count }, (_, i) => ({ name: `${name}-${i}` }))
          }
        });
        return r.json().data;
      };
      const a = await mkGroup('A', 17);
      const b = await mkGroup('B', 17);

      const gen = await app.inject({
        method: 'POST',
        url: `/v1/master/products/${productId}/variants/generate`,
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          groups: [
            { group_id: a.group.id, value_ids: a.values.map((v: { id: string }) => v.id) },
            { group_id: b.group.id, value_ids: b.values.map((v: { id: string }) => v.id) }
          ]
        }
      });
      expect(gen.statusCode).toBe(422);
      expect(gen.json().error.code).toBe('VARIANT_LIMIT_EXCEEDED');
    });
  });
});
