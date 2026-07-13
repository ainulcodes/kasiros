import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// TECHNICAL_DESIGN §9.9 — PPN engine reports + e-Faktur CSV export.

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

  // 1 sale of 50k (incl. 11% PPN → DPP ~45045, PPN ~4955)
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

  // 1 goods receipt net-terms with 11% PPN masukan (subtotal 100k → PPN 11k)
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
    url: '/v1/inventory/goods-receipts',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: {
      terms: 'net', ppn_pct: '11',
      lines: [
        {
          ingredient_id: ing.json().data.id,
          warehouse_id: wh.json().data.id,
          qty: '100',
          unit_cost: '1000'
        }
      ]
    }
  });

  const today = new Date();
  return {
    app, owner,
    year: String(today.getUTCFullYear()),
    month: String(today.getUTCMonth() + 1)
  };
}

describe('Finance — Tax / PPN (§9.9)', () => {
  it('summary returns the period output + input + net', async () => {
    const { app, owner, year, month } = await setup();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/ppn/summary?year=${year}&month=${month}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(Number(d.output_ppn)).toBeCloseTo(4954.95, 1); // 50000 - 50000/1.11
    expect(Number(d.input_ppn)).toBeCloseTo(11000, 1);    // 100000 * 11%
    expect(Number(d.net_payable)).toBeCloseTo(Number(d.output_ppn) - Number(d.input_ppn), 1);
    expect(d.status).toBe('refundable');                  // input > output here
  });

  it('invoice list groups one row per source document', async () => {
    const { app, owner, year, month } = await setup();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/ppn/invoices?year=${year}&month=${month}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const list = res.json().data.invoices;
    const outputs = list.filter((i: { direction: string }) => i.direction === 'output');
    const inputs = list.filter((i: { direction: string }) => i.direction === 'input');
    expect(outputs).toHaveLength(1);
    expect(inputs).toHaveLength(1);
    expect(Number(outputs[0].ppn_amount)).toBeCloseTo(4954.95, 1);
    expect(Number(inputs[0].ppn_amount)).toBeCloseTo(11000, 1);
  });

  it('e-faktur CSV export emits FK header + one row per output sale', async () => {
    const { app, owner, year, month } = await setup();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/exports/efaktur.csv?year=${year}&month=${month}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['x-kasiros-efaktur-rows']).toBe('1');
    const csv = res.body as string;
    expect(csv).toMatch(/^FK,KD_JENIS_TRANSAKSI/);
    const rows = csv.trim().split('\n');
    expect(rows.length).toBe(2);                          // header + 1 FK row
    expect(rows[1].startsWith('FK,01,0,')).toBe(true);    // KD_JENIS_TRANSAKSI=01, no NSFP allocation in this test
    expect(rows[1]).toContain(`,${month},${year},`);      // MASA, TAHUN
  });

  it('e-faktur export rejects missing year+month', async () => {
    const { app, owner } = await setup();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/exports/efaktur.csv`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('closing + reversing journals are excluded from PPN totals', async () => {
    const { app, owner, year, month } = await setup();

    // Void the only sale — that posts a reversing journal that credits 1-1000
    // and debits 2-1100 (mirror), undoing the original output PPN. Both
    // journals exist; the report must still net to 0 output PPN because
    // reversing is excluded from the count (otherwise we'd double-subtract).
    const txs = await app.inject({
      method: 'GET',
      url: '/v1/pos/transactions',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const txId = txs.json().data[0].id;
    await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/void`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { reason: 'tax test' }
    });

    const after = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/ppn/summary?year=${year}&month=${month}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    // Original sale's PPN keluaran (4-1100) is unchanged; reversing journal is
    // excluded by journal_type filter — so output_ppn is still the original
    // amount, not zero. The "exclude reversing" behavior keeps a void from
    // double-subtracting in the period (the reversing journal would otherwise
    // contribute its own debit to 2-1100, making net -original).
    expect(Number(after.json().data.output_ppn)).toBeCloseTo(4954.95, 1);
  });
});
