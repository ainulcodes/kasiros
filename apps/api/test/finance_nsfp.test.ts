import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';
import { formatFakturNumber, assignNextFaktur } from '../src/modules/finance/internal/nsfp.js';
import { deriveTaxDeadlines } from '../src/modules/finance/internal/calendar.js';

// TECHNICAL_DESIGN §9.9.1 — NSFP allocation + POS faktur assignment +
// e-Faktur CSV with real NOMOR_FAKTUR numbers. Also covers the derived
// tax calendar deadline generator.

describe('Finance — NSFP allocation', () => {
  it('format produces DJP display form KKK.SBB-YY.NNNNNNNN', () => {
    expect(formatFakturNumber('000', 2026, 1)).toBe('010.000-26.00000001');
    expect(formatFakturNumber('123', 2025, 999_999)).toBe('010.123-25.00999999');
  });

  it('POST /tax/nsfp records a range; GET lists it with remaining', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');

    const created = await app.inject({
      method: 'POST',
      url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: 2026, start_no: 1, end_no: 100 }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.status).toBe('active');

    const list = await app.inject({
      method: 'GET',
      url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.statusCode).toBe(200);
    const rows = list.json().data;
    expect(rows).toHaveLength(1);
    expect(rows[0].remaining).toBe(100);
    expect(rows[0].capacity).toBe(100);
  });

  it('rejects overlapping ranges', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    await app.inject({
      method: 'POST',
      url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: 2026, start_no: 1, end_no: 100 }
    });
    const dupe = await app.inject({
      method: 'POST',
      url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: 2026, start_no: 50, end_no: 150 }
    });
    expect(dupe.statusCode).toBe(400);
    expect(dupe.json().error.message).toMatch(/overlap/);
  });

  it('revoke flips status; subsequent allocations skip the revoked range', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const created = await app.inject({
      method: 'POST',
      url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: 2026, start_no: 1, end_no: 100 }
    });
    const id = created.json().data.id;
    const rev = await app.inject({
      method: 'PATCH',
      url: `/v1/finance/tax/nsfp/${id}/revoke`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() }
    });
    expect(rev.statusCode).toBe(200);
    expect(rev.json().data.status).toBe('revoked');

    // status endpoint reports zero remaining since the only range is revoked.
    const status = await app.inject({
      method: 'GET', url: '/v1/finance/tax/nsfp/status',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(status.json().data.remaining).toBe(0);
  });
});

describe('Finance — POS commit assigns faktur for NPWP customers', () => {
  it('full chain: alloc range → register customer w/ NPWP → POS commit → e-Faktur CSV', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');

    // Allocate an NSFP range.
    await app.inject({
      method: 'POST', url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: new Date().getUTCFullYear(), start_no: 1, end_no: 10 }
    });

    // Outlet + shift + product
    const outlet = await app.inject({
      method: 'POST', url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
    });
    const outletId = outlet.json().data.id;
    const shift = await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, opening_float: '0' }
    });
    const shiftId = shift.json().data.id;
    const product = await app.inject({
      method: 'POST', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });
    const productId = product.json().data.id;

    // Customer with NPWP.
    const cust = await app.inject({
      method: 'POST', url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        code: `C-${idGen().slice(-4)}`,
        name: 'PT Example',
        npwp: '012345678901000',
        address: 'Jl Sudirman 1'
      }
    });
    const customerId = cust.json().data.id;

    // Commit a sale linked to that customer.
    const tx = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId, shift_id: shiftId,
        customer_id: customerId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(tx.statusCode).toBe(201);
    const yearStr = String(new Date().getUTCFullYear()).slice(-2);
    expect(tx.json().data.fakturPajakNo).toBe(`010.000-${yearStr}.00000001`);

    // The NSFP range now shows 1 used.
    const list = await app.inject({
      method: 'GET', url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.json().data[0].remaining).toBe(9);

    // The e-Faktur CSV emits that number in NOMOR_FAKTUR.
    const today = new Date();
    const csv = await app.inject({
      method: 'GET',
      url: `/v1/finance/tax/exports/efaktur.csv?year=${today.getUTCFullYear()}&month=${today.getUTCMonth() + 1}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain(`010.000-${yearStr}.00000001`);
    expect(csv.headers['x-kasiros-efaktur-missing-faktur']).toBe('0');
  });

  it('walk-in sale (no customer) does NOT consume an NSFP number', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    await app.inject({
      method: 'POST', url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: new Date().getUTCFullYear(), start_no: 1, end_no: 10 }
    });

    const outlet = await app.inject({
      method: 'POST', url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
    });
    const shift = await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outlet.json().data.id, opening_float: '0' }
    });
    const product = await app.inject({
      method: 'POST', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Tea', sku: `T-${idGen().slice(-6)}`, base_price: '30000' }
    });
    await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id, shift_id: shift.json().data.id,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '30000' }
      }
    });

    const status = await app.inject({
      method: 'GET', url: '/v1/finance/tax/nsfp/status',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(status.json().data.remaining).toBe(10);
  });

  it('exhausts the range and commits cleanly when NSFP runs out', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    // Range with only 1 number.
    await app.inject({
      method: 'POST', url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: new Date().getUTCFullYear(), start_no: 1, end_no: 1 }
    });

    const outlet = await app.inject({
      method: 'POST', url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
    });
    const shift = await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outlet.json().data.id, opening_float: '0' }
    });
    const product = await app.inject({
      method: 'POST', url: '/v1/master/products',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
    });
    const cust = await app.inject({
      method: 'POST', url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `C-${idGen().slice(-4)}`, name: 'PT Buyer', npwp: '012345678901000' }
    });

    // First sale → assigned. Second sale → range exhausted, still commits.
    const first = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id, shift_id: shift.json().data.id,
        customer_id: cust.json().data.id,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(first.json().data.fakturPajakNo).toBeTruthy();

    const second = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id, shift_id: shift.json().data.id,
        customer_id: cust.json().data.id,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().data.fakturPajakNo ?? null).toBeNull();

    // Range is now exhausted.
    const list = await app.inject({
      method: 'GET', url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(list.json().data[0].status).toBe('exhausted');
    expect(list.json().data[0].remaining).toBe(0);
  });
});

describe('Finance — assignNextFaktur (low-level concurrency)', () => {
  it('serializes concurrent calls so two callers never get the same number', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    await app.inject({
      method: 'POST', url: '/v1/finance/tax/nsfp',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { branch_code: '000', year: new Date().getUTCFullYear(), start_no: 1, end_no: 5 }
    });

    // Need a tenant-scoped db reference. Easiest path: use the global db with
    // app.tenant_id explicitly set, since assignNextFaktur uses raw SQL anyway.
    const { db } = await import('@kasiros/db');
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`SELECT set_config('app.tenant_id', ${owner.tenantId}, false)`);

    const results = await Promise.all([
      assignNextFaktur(db, owner.tenantId),
      assignNextFaktur(db, owner.tenantId),
      assignNextFaktur(db, owner.tenantId)
    ]);
    const numbers = results.map((r) => r?.fakturNo).filter(Boolean);
    expect(numbers).toHaveLength(3);
    expect(new Set(numbers).size).toBe(3); // all distinct
  });
});

describe('Finance — tax calendar deadlines', () => {
  it('derives PPN + PPh + BPJS deadlines for a single fiscal month', () => {
    // Fiscal masa 2026-05 → deadlines all fall in 2026-06.
    const events = deriveTaxDeadlines('2026-06-01', '2026-06-30');
    const cats = events.map((e) => `${e.category}:${e.due_date}`).sort();
    expect(cats).toEqual([
      'bpjs:2026-06-10',
      'bpjs:2026-06-15',
      'pph21:2026-06-10',
      'pph21:2026-06-20',
      'pph25:2026-06-15',
      'ppn:2026-06-30'
    ]);
  });

  it('walks multiple fiscal months across a window', () => {
    const events = deriveTaxDeadlines('2026-06-01', '2026-07-31');
    // 2 fiscal masas (May → June deadlines, June → July deadlines), 6 each.
    expect(events).toHaveLength(12);
  });

  it('GET /tax/calendar returns derived + overrides merged by date', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');

    await app.inject({
      method: 'POST', url: '/v1/finance/tax/calendar',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        due_date: '2026-06-15',
        category: 'spt',
        title: 'SPT Tahunan filing'
      }
    });

    const res = await app.inject({
      method: 'GET', url: '/v1/finance/tax/calendar?from=2026-06-01&to=2026-06-30',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const events = res.json().data.events;
    const titles = events.map((e: { title: string }) => e.title);
    expect(titles).toContain('SPT Tahunan filing');
    expect(events.length).toBeGreaterThanOrEqual(7); // 6 derived + 1 override
  });

  it('PATCH /tax/calendar/:id marks an override done', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'pro');
    const created = await app.inject({
      method: 'POST', url: '/v1/finance/tax/calendar',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { due_date: '2026-06-15', category: 'ppn', title: 'PPN extra' }
    });
    const id = created.json().data.id;
    const done = await app.inject({
      method: 'PATCH', url: `/v1/finance/tax/calendar/${id}`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { status: 'done' }
    });
    expect(done.statusCode).toBe(200);
    expect(done.json().data.status).toBe('done');
    expect(done.json().data.doneAt).toBeTruthy();
  });
});
