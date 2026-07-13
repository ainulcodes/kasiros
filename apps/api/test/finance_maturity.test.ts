import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Finance maturity (financial-safety bar) — TECHNICAL_DESIGN §9.7 / §9.8:
//   • trial balance / income statement / balance sheet computed from journals
//   • manual journal post (balanced + period-open guard)
//   • period close posts a closing journal + flips status
//   • after close, all journal-posting endpoints reject with PERIOD_CLOSED

async function setupSale() {
  // Set up a tenant + one cash sale so the books have real numbers to report.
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
    payload: { outlet_id: outletId, opening_float: '0' }
  });
  const shiftId = shift.json().data.id;

  const product = await app.inject({
    method: 'POST',
    url: '/v1/master/products',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
  });
  const productId = product.json().data.id;

  await app.inject({
    method: 'POST',
    url: '/v1/pos/transactions:commit',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: {
      outlet_id: outletId, shift_id: shiftId,
      items: [{ product_id: productId, qty: '1' }],
      payment: { method: 'cash', amount: '50000' }
    }
  });

  return { app, owner, outletId };
}

describe('Finance maturity — reports (§9.8)', () => {
  it('trial balance: every account balanced — total debit = total credit', async () => {
    const { app, owner } = await setupSale();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/trial-balance',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(Number(data.total_debit)).toBeCloseTo(Number(data.total_credit));
    expect(Number(data.imbalance)).toBeCloseTo(0);
    // The CoA was seeded (~32 accounts).
    expect(data.accounts.length).toBeGreaterThanOrEqual(30);
  });

  it('income statement: net revenue = gross − contra, net income = net revenue − expense', async () => {
    const { app, owner } = await setupSale();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/income-statement',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(Number(d.gross_revenue)).toBeGreaterThan(0);
    expect(Number(d.net_revenue)).toBeCloseTo(Number(d.gross_revenue) - Number(d.contra_revenue));
    expect(Number(d.net_income)).toBeCloseTo(Number(d.net_revenue) - Number(d.total_expense));
  });

  it('balance sheet: assets = liabilities + equity + unclosed_earnings', async () => {
    const { app, owner } = await setupSale();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/finance/reports/balance-sheet',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(Number(d.imbalance)).toBeCloseTo(0); // the §9.8.2 invariant
  });
});

describe('Finance maturity — manual journal post (§9.6)', () => {
  it('rejects an unbalanced manual journal', async () => {
    const { app, owner } = await setupSale();
    const coa = await app.inject({
      method: 'GET',
      url: '/v1/finance/chart-of-accounts',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const cash = coa.json().data.find((a: { code: string }) => a.code === '1-1000');
    const sales = coa.json().data.find((a: { code: string }) => a.code === '4-1000');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/finance/journals/manual',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        description: 'unbalanced',
        lines: [
          { account_id: cash.id, debit: '1000' },
          { account_id: sales.id, credit: '999' }
        ]
      }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('posts a balanced manual journal and includes it in trial balance', async () => {
    const { app, owner } = await setupSale();
    const coa = await app.inject({
      method: 'GET',
      url: '/v1/finance/chart-of-accounts',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const cash = coa.json().data.find((a: { code: string }) => a.code === '1-1000');
    const bank = coa.json().data.find((a: { code: string }) => a.code === '1-1200');

    const tbBefore = await app.inject({
      method: 'GET', url: '/v1/finance/reports/trial-balance',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const cashBefore = Number(tbBefore.json().data.accounts.find((a: { code: string }) => a.code === '1-1000').balance);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/finance/journals/manual',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        description: 'deposit cash to bank',
        lines: [
          { account_id: bank.id, debit: '500000' },
          { account_id: cash.id, credit: '500000' }
        ]
      }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.journalType).toBe('manual');

    const tbAfter = await app.inject({
      method: 'GET', url: '/v1/finance/reports/trial-balance',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const cashAfter = Number(tbAfter.json().data.accounts.find((a: { code: string }) => a.code === '1-1000').balance);
    expect(cashAfter).toBeCloseTo(cashBefore - 500000);
  });
});

describe('Finance maturity — period close (§9.7)', () => {
  it('closes the period, posts a closing journal, and refuses subsequent posts', async () => {
    const { app, owner } = await setupSale();

    const periods = await app.inject({
      method: 'GET',
      url: '/v1/finance/fiscal-periods',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const period = periods.json().data[0];
    expect(period.status).toBe('open');

    const close = await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${period.id}/close`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(close.statusCode).toBe(200);
    expect(close.json().data.status).toBe('closed');
    expect(close.json().data.closing_journal_id).toBeTruthy();

    // After close: manual post rejected.
    const coa = await app.inject({
      method: 'GET', url: '/v1/finance/chart-of-accounts',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const cash = coa.json().data.find((a: { code: string }) => a.code === '1-1000');
    const sales = coa.json().data.find((a: { code: string }) => a.code === '4-1000');
    const post = await app.inject({
      method: 'POST',
      url: '/v1/finance/journals/manual',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        lines: [
          { account_id: cash.id, debit: '1000' },
          { account_id: sales.id, credit: '1000' }
        ]
      }
    });
    expect(post.statusCode).toBe(409);
    expect(post.json().error.code).toBe('PERIOD_CLOSED');

    // After close: POS commit for the same month rejected.
    const outlet = await app.inject({
      method: 'POST',
      url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Second' }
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
      payload: { name: 'Espresso', sku: `ESP-${idGen().slice(-6)}`, base_price: '30000' }
    });
    const commit = await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id,
        shift_id: shift.json().data.id,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '30000' }
      }
    });
    expect(commit.statusCode).toBe(409);
    expect(commit.json().error.code).toBe('PERIOD_CLOSED');
  });

  it('rejects closing a period that has an open opname session', async () => {
    const { app, owner, outletId } = await setupSale();

    // open opname session in the current period.
    const wh = await app.inject({
      method: 'POST',
      url: '/v1/inventory/warehouses',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'KIT', name: 'Kitchen' }
    });
    const ing = await app.inject({
      method: 'POST',
      url: '/v1/inventory/ingredients',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { sku: `MILK-${idGen().slice(-6)}`, name: 'Milk' }
    });
    await app.inject({
      method: 'POST',
      url: '/v1/inventory/stock-movements',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        warehouse_id: wh.json().data.id,
        ingredient_id: ing.json().data.id,
        qty_change: '100',
        movement_type: 'opening'
      }
    });
    await app.inject({
      method: 'POST',
      url: '/v1/inventory/opname/sessions',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { warehouse_id: wh.json().data.id }
    });

    const periods = await app.inject({
      method: 'GET',
      url: '/v1/finance/fiscal-periods',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const period = periods.json().data[0];

    const close = await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${period.id}/close`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(close.statusCode).toBe(400);
    expect(close.json().error.code).toBe('VALIDATION');
  });
});
