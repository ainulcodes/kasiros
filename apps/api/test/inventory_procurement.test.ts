import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Inventory procurement (financial-safety bar): goods receipt → WAC + purchase
// journal; stock opname → variance adjustment + Selisih journal.
// Runs on 'pro' (grants inventory + finance).

async function setup() {
  const app = await getApp();
  const owner = await bootstrapTenant('OWNER', 'pro');

  const outlet = await app.inject({
    method: 'POST',
    url: '/v1/pos/outlets',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
  });
  const outletId = outlet.json().data.id;

  const wh = await app.inject({
    method: 'POST',
    url: '/v1/inventory/warehouses',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { outlet_id: outletId, code: 'KIT', name: 'Kitchen' }
  });
  const warehouseId = wh.json().data.id;

  const ing = await app.inject({
    method: 'POST',
    url: '/v1/inventory/ingredients',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }
  });
  const ingredientId = ing.json().data.id;

  return { app, owner, outletId, warehouseId, ingredientId };
}

describe('Inventory — Goods Receipt (§8.6 / §10.2)', () => {
  it('receives stock, moves balance, sets weighted-average cost', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();

    const grn = await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        supplier_name: 'PT Susu',
        terms: 'cod',
        lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '100', unit_cost: '5000' }]
      }
    });
    expect(grn.statusCode).toBe(201);
    expect(Number(grn.json().data.total)).toBeCloseTo(500000);
    expect(grn.json().data.lines).toHaveLength(1);

    const bal = await app.inject({
      method: 'GET',
      url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(bal.json().data[0].qtyOnHand)).toBeCloseTo(100);

    const ingList = await app.inject({
      method: 'GET',
      url: '/v1/inventory/ingredients',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const row = ingList.json().data.find((i: { id: string }) => i.id === ingredientId);
    expect(Number(row.weightedAvgCost)).toBeCloseTo(5000);
  });

  it('blends weighted-average cost across two receipts', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();

    // 100 @ 5000, then 100 @ 7000 → WAC = (100*5000 + 100*7000)/200 = 6000
    for (const cost of ['5000', '7000']) {
      await app.inject({
        method: 'POST',
        url: '/v1/inventory/goods-receipts',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          terms: 'cod',
          lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '100', unit_cost: cost }]
        }
      });
    }
    const ingList = await app.inject({
      method: 'GET',
      url: '/v1/inventory/ingredients',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const row = ingList.json().data.find((i: { id: string }) => i.id === ingredientId);
    expect(Number(row.weightedAvgCost)).toBeCloseTo(6000);
  });

  it('posts a balanced purchase journal with PPN masukan (net terms)', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();

    const grn = await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'net',
        ppn_pct: '11',
        lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '10', unit_cost: '10000' }]
      }
    });
    const grnId = grn.json().data.id;
    // subtotal 100000, ppn 11000, total 111000
    expect(Number(grn.json().data.ppnAmount)).toBeCloseTo(11000);

    const journals = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals?source_id=${grnId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const j = journals.json().data[0];
    expect(j).toBeTruthy();
    expect(j.journalType).toBe('purchase');
    expect(Number(j.totalDebit)).toBeCloseTo(Number(j.totalCredit));
    expect(Number(j.totalDebit)).toBeCloseTo(111000);

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals/${j.id}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const lines = detail.json().data.lines;
    const debit = lines.reduce((s: number, l: { debit: string }) => s + Number(l.debit), 0);
    const credit = lines.reduce((s: number, l: { credit: string }) => s + Number(l.credit), 0);
    expect(debit).toBeCloseTo(credit);
    expect(lines.length).toBeGreaterThanOrEqual(3); // Dr inventory, Dr PPN, Cr AP
  });

  it('rejects a receipt with no lines', async () => {
    const { app, owner } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { terms: 'cod', lines: [] }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });
});

describe('Inventory — Stock Opname (§10.4)', () => {
  it('open → count → commit posts a loss adjustment journal', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();

    // Receive 100 @ 5000 so WAC = 5000 and there is a balance to count.
    await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '100', unit_cost: '5000' }]
      }
    });

    const session = await app.inject({
      method: 'POST',
      url: '/v1/inventory/opname/sessions',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { warehouse_id: warehouseId }
    });
    expect(session.statusCode).toBe(201);
    const sessionId = session.json().data.id;
    expect(session.json().data.lines[0].qtySystem).toBeTruthy();

    // Counted 90 vs system 100 → variance −10 → loss value 10 * 5000 = 50000
    await app.inject({
      method: 'POST',
      url: `/v1/inventory/opname/sessions/${sessionId}/counts`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { counts: [{ ingredient_id: ingredientId, qty_counted: '90' }] }
    });

    const commit = await app.inject({
      method: 'POST',
      url: `/v1/inventory/opname/sessions/${sessionId}/commit`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(commit.statusCode).toBe(200);
    expect(commit.json().data.status).toBe('committed');
    expect(Number(commit.json().data.varianceValue)).toBeCloseTo(-50000);

    // Balance adjusted down to 90.
    const bal = await app.inject({
      method: 'GET',
      url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(bal.json().data[0].qtyOnHand)).toBeCloseTo(90);

    // Balanced adjustment journal exists.
    const journals = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals?source_id=${sessionId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const j = journals.json().data[0];
    expect(j).toBeTruthy();
    expect(j.journalType).toBe('adjustment');
    expect(Number(j.totalDebit)).toBeCloseTo(50000);
    expect(Number(j.totalDebit)).toBeCloseTo(Number(j.totalCredit));
  });

  it('cancel discards the session with no side effects', async () => {
    const { app, owner, warehouseId, ingredientId } = await setup();
    await app.inject({
      method: 'POST',
      url: '/v1/inventory/goods-receipts',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        terms: 'cod',
        lines: [{ ingredient_id: ingredientId, warehouse_id: warehouseId, qty: '50', unit_cost: '1000' }]
      }
    });
    const session = await app.inject({
      method: 'POST',
      url: '/v1/inventory/opname/sessions',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { warehouse_id: warehouseId }
    });
    const sessionId = session.json().data.id;

    const cancel = await app.inject({
      method: 'POST',
      url: `/v1/inventory/opname/sessions/${sessionId}/cancel`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json().data.status).toBe('cancelled');

    // Balance untouched (still 50).
    const bal = await app.inject({
      method: 'GET',
      url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(bal.json().data[0].qtyOnHand)).toBeCloseTo(50);

    // A committed session cannot be cancelled (sanity on the guard).
    const recommit = await app.inject({
      method: 'POST',
      url: `/v1/inventory/opname/sessions/${sessionId}/commit`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(recommit.statusCode).toBe(400); // already cancelled, cannot commit
  });
});
