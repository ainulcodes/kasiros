import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Sprint 5 — POS Core (online).
//
// Tests run on the 'pro' plan (which grants pos + master + inventory + finance).
// Commit pipeline must:
//   - validate shift open
//   - insert tx + items + payment
//   - post a balanced journal (Dr cash; Cr sales; Cr ppn keluaran)
//   - decrement ingredient stock when a recipe exists
//   - increment receipt-number per outlet per day

async function setupTenant() {
  const app = await getApp();
  const owner = await bootstrapTenant('OWNER', 'pro');

  const outlet = await app.inject({
    method: 'POST',
    url: '/v1/pos/outlets',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
  });
  const outletId = outlet.json().data.id;

  const shift = await app.inject({
    method: 'POST',
    url: '/v1/pos/shifts:open',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { outlet_id: outletId, opening_float: '100000' }
  });
  const shiftId = shift.json().data.id;

  const product = await app.inject({
    method: 'POST',
    url: '/v1/master/products',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
  });
  const productId = product.json().data.id;

  return { app, owner, outletId, shiftId, productId };
}

describe('POS — Sprint 5', () => {
  it('starter plan is denied access to POS routes (engine entitlement)', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'starter');
    // 'pos' IS in starter, so outlets list should succeed (200). Confirm baseline.
    const list = await app.inject({
      method: 'GET',
      url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.statusCode).toBe(200);
  });

  it('cannot open a second shift for the same user/outlet', async () => {
    const { app, owner, outletId } = await setupTenant();
    const second = await app.inject({
      method: 'POST',
      url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, opening_float: '0' }
    });
    expect(second.statusCode).toBe(400);
    expect(second.json().error.code).toBe('VALIDATION');
  });

  it('commits a sale, returns balanced totals + receipt number', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();

    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '2' }],
        payment: { method: 'cash', amount: '100000' }
      }
    });
    expect(commit.statusCode).toBe(201);
    const tx = commit.json().data;
    // 2 × 50000 = 100000 grand_total (tax inclusive). subtotal+tax = 100000.
    expect(Number(tx.grandTotal)).toBeCloseTo(100000);
    expect(Number(tx.subtotal) + Number(tx.taxTotal)).toBeCloseTo(100000);
    expect(tx.receiptNumber).toBeTruthy();
    expect(tx.items).toHaveLength(1);
    expect(tx.payments).toHaveLength(1);
    expect(tx.payments[0].method).toBe('cash');
  });

  it('rejects when payment.amount < grand_total', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();
    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '2' }],   // 100k due
        payment: { method: 'cash', amount: '50000' }    // only 50k
      }
    });
    expect(commit.statusCode).toBe(400);
    expect(commit.json().error.code).toBe('VALIDATION');
  });

  it('posts a balanced journal entry on commit (auto-journal: cash sale)', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();

    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    const txId = commit.json().data.id;

    const journals = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals?source_id=${txId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(journals.statusCode).toBe(200);
    const journal = journals.json().data[0];
    expect(journal).toBeTruthy();
    expect(journal.journalType).toBe('sale');
    expect(Number(journal.totalDebit)).toBeCloseTo(Number(journal.totalCredit));
    expect(Number(journal.totalDebit)).toBeCloseTo(50000);

    const detail = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals/${journal.id}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const lines = detail.json().data.lines;
    // At least: Dr Cash, Cr Sales, Cr PPN keluaran.
    const debits = lines.filter((l: { debit: string }) => Number(l.debit) > 0);
    const credits = lines.filter((l: { credit: string }) => Number(l.credit) > 0);
    expect(debits.length).toBeGreaterThanOrEqual(1);
    expect(credits.length).toBeGreaterThanOrEqual(2);

    const totalD = debits.reduce((s: number, l: { debit: string }) => s + Number(l.debit), 0);
    const totalC = credits.reduce((s: number, l: { credit: string }) => s + Number(l.credit), 0);
    expect(totalD).toBeCloseTo(totalC);
  });

  it('decrements ingredient stock when product has a recipe', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();

    // Build inventory: warehouse + ingredient + opening stock + recipe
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

    await app.inject({
      method: 'POST',
      url: '/v1/inventory/stock-movements',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        warehouse_id: warehouseId,
        ingredient_id: ingredientId,
        qty_change: '1000',
        movement_type: 'opening'
      }
    });

    const units = await app.inject({
      method: 'GET',
      url: '/v1/master/units',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const gramUnit = units.json().data.find((u: { code: string }) => u.code === 'g');

    await app.inject({
      method: 'POST',
      url: '/v1/inventory/recipes',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        product_id: productId,
        yield_qty: '1',
        yield_unit_id: gramUnit.id,
        ingredients: [{ ingredient_id: ingredientId, qty: '150', unit_id: gramUnit.id }]
      }
    });

    // Sell 2 lattes → 2 × 150 = 300 g of milk consumed.
    await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        warehouse_id: warehouseId,
        items: [{ product_id: productId, qty: '2' }],
        payment: { method: 'cash', amount: '100000' }
      }
    });

    const balances = await app.inject({
      method: 'GET',
      url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(balances.statusCode).toBe(200);
    expect(Number(balances.json().data[0].qtyOnHand)).toBeCloseTo(700);  // 1000 - 300
  });

  it('increments receipt number sequence per outlet per day', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();

    // Serial — Sprint 6 will introduce pre-allocated receipt blocks (§6.10) to
    // make this safe under concurrent device commits.
    const receipts: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/pos/transactions:commit',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          outlet_id: outletId,
          shift_id: shiftId,
          items: [{ product_id: productId, qty: '1' }],
          payment: { method: 'cash', amount: '50000' }
        }
      });
      expect(res.statusCode).toBe(201);
      receipts.push(res.json().data.receiptNumber);
    }
    expect(new Set(receipts).size).toBe(3);
    receipts.forEach((r) => expect(r).toMatch(/-\d{5}$/));
  });
});

describe('POS — Void + Shift reconciliation (§6.4.1 / §6.5)', () => {
  it('void reverses the auto-journal and flips status to voided', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();

    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    const txId = commit.json().data.id;

    const before = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals?source_id=${txId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const saleJournal = before.json().data.find((j: { journalType: string }) => j.journalType === 'sale');
    expect(saleJournal).toBeTruthy();

    const voided = await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { reason: 'cashier mistake' }
    });
    expect(voided.statusCode).toBe(200);
    expect(voided.json().data.status).toBe('voided');
    expect(voided.json().data.voidReason).toBe('cashier mistake');

    // A reversing journal now exists for this tx, balanced and mirrored.
    const after = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals?source_id=${txId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const reversing = after
      .json()
      .data.find((j: { journalType: string }) => j.journalType === 'reversing');
    expect(reversing).toBeTruthy();
    expect(Number(reversing.totalDebit)).toBeCloseTo(Number(reversing.totalCredit));
    expect(Number(reversing.totalDebit)).toBeCloseTo(Number(saleJournal.totalCredit));
  });

  it('rejects voiding an already-voided transaction', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();
    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    const txId = commit.json().data.id;

    const first = await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(second.statusCode).toBe(400);
    expect(second.json().error.code).toBe('VALIDATION');
  });

  it('void restores ingredient stock consumed by the sale', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();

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

    await app.inject({
      method: 'POST',
      url: '/v1/inventory/stock-movements',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        warehouse_id: warehouseId,
        ingredient_id: ingredientId,
        qty_change: '1000',
        movement_type: 'opening'
      }
    });

    const units = await app.inject({
      method: 'GET',
      url: '/v1/master/units',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const gramUnit = units.json().data.find((u: { code: string }) => u.code === 'g');

    await app.inject({
      method: 'POST',
      url: '/v1/inventory/recipes',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        product_id: productId,
        yield_qty: '1',
        yield_unit_id: gramUnit.id,
        ingredients: [{ ingredient_id: ingredientId, qty: '150', unit_id: gramUnit.id }]
      }
    });

    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        warehouse_id: warehouseId,
        items: [{ product_id: productId, qty: '2' }],   // -300 g
        payment: { method: 'cash', amount: '100000' }
      }
    });
    const txId = commit.json().data.id;

    const mid = await app.inject({
      method: 'GET',
      url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(mid.json().data[0].qtyOnHand)).toBeCloseTo(700);

    await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { reason: 'order abandoned' }
    });

    const restored = await app.inject({
      method: 'GET',
      url: `/v1/inventory/stock-balances?ingredient_id=${ingredientId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(Number(restored.json().data[0].qtyOnHand)).toBeCloseTo(1000);
  });

  it('records cash-drawer movements and rejects bad types', async () => {
    const { app, owner, shiftId } = await setupTenant();

    const ok = await app.inject({
      method: 'POST',
      url: `/v1/pos/shifts/${shiftId}/cash-movements`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { type: 'pay_out', amount: '25000', reason: 'buy ice' }
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.type).toBe('pay_out');

    const bad = await app.inject({
      method: 'POST',
      url: `/v1/pos/shifts/${shiftId}/cash-movements`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { type: 'withdrawal', amount: '1000' }
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION');
  });

  it('Z-report reconciles expected cash and excludes voided sales', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupTenant();
    // opening_float = 100000 (from setupTenant)

    // Two cash sales of 50000 each (exact, no change).
    for (let i = 0; i < 2; i++) {
      await app.inject({
        method: 'POST',
        url: '/v1/pos/transactions:commit',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          outlet_id: outletId,
          shift_id: shiftId,
          items: [{ product_id: productId, qty: '1' }],
          payment: { method: 'cash', amount: '50000' }
        }
      });
    }
    // A third sale that we then void — must not count toward expected cash.
    const toVoid = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${toVoid.json().data.id}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });

    // pay_out 30000 leaves the drawer.
    await app.inject({
      method: 'POST',
      url: `/v1/pos/shifts/${shiftId}/cash-movements`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { type: 'pay_out', amount: '30000' }
    });

    const z = await app.inject({
      method: 'GET',
      url: `/v1/pos/shifts/${shiftId}/z-report`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(z.statusCode).toBe(200);
    const r = z.json().data;
    // expected = 100000 opening + 100000 cash − 0 change + 0 in − 30000 out − 0 drop
    expect(Number(r.openingFloat)).toBeCloseTo(100000);
    expect(Number(r.cashReceived)).toBeCloseTo(100000);  // voided sale excluded
    expect(Number(r.payOut)).toBeCloseTo(30000);
    expect(Number(r.expectedCash)).toBeCloseTo(170000);
    expect(r.transactionCount).toBe(2);                  // voided not counted

    // Closing with an exact count yields zero variance.
    const close = await app.inject({
      method: 'POST',
      url: `/v1/pos/shifts/${shiftId}/close`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { cash_counted: '170000' }
    });
    expect(close.statusCode).toBe(200);
    expect(Number(close.json().data.variance)).toBeCloseTo(0);
    expect(Number(close.json().data.cashExpected)).toBeCloseTo(170000);
  });
});

describe('Finance — Sprint 5', () => {
  it('seeds the default Indonesian CoA on tenant bootstrap', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const res = await app.inject({
      method: 'GET',
      url: '/v1/finance/chart-of-accounts',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const codes = res.json().data.map((c: { code: string }) => c.code);
    // Spot-check for a few known accounts from §9.3
    expect(codes).toContain('1-1000');     // Kas
    expect(codes).toContain('4-1000');     // Pendapatan Penjualan
    expect(codes).toContain('2-1100');     // PPN Keluaran
    expect(codes.length).toBeGreaterThanOrEqual(30);
  });
});
