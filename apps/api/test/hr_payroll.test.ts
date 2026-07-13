import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// End-to-end HR engine: employees → payroll period → run → balanced journal.
// Runs on the 'enterprise' plan (the plan that bundles hr).

describe('HR — Employees + Payroll run', () => {
  it('hires an employee with PTKP and basic salary', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'enterprise');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/hr/employees',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        name: 'Andi Pratama',
        nik: '3171010101010001',
        ptkp_status: 'K/1',
        basic_salary: '8000000',
        joined_at: '2024-01-15'
      }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.ptkpStatus).toBe('K/1');
    expect(Number(res.json().data.basicSalary)).toBe(8_000_000);
  });

  it('rejects invalid PTKP status', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'enterprise');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/hr/employees',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'X', ptkp_status: 'BAD' }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('payroll run computes PPh + BPJS and posts a balanced journal', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'enterprise');

    // Two employees, different PTKP statuses to exercise the math.
    await app.inject({
      method: 'POST',
      url: '/v1/hr/employees',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'TK0 Junior', ptkp_status: 'TK/0', basic_salary: '5000000' }
    });
    await app.inject({
      method: 'POST',
      url: '/v1/hr/employees',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'K2 Senior', ptkp_status: 'K/2', basic_salary: '15000000' }
    });

    // Open period for January 2025.
    const period = await app.inject({
      method: 'POST',
      url: '/v1/hr/payroll/periods',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { year: 2025, month: 1 }
    });
    expect(period.statusCode).toBe(201);
    const periodId = period.json().data.id;

    const run = await app.inject({
      method: 'POST',
      url: `/v1/hr/payroll/periods/${periodId}/run`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(run.statusCode).toBe(201);
    expect(Number(run.json().data.totalGross)).toBeCloseTo(20_000_000);
    expect(Number(run.json().data.totalPph21)).toBeGreaterThan(0);
    expect(Number(run.json().data.totalBpjsEmployer)).toBeGreaterThan(0);
    expect(Number(run.json().data.totalNet)).toBeGreaterThan(0);
    expect(run.json().data.journalId).toBeTruthy();

    // Journal balances Dr = Cr.
    const journal = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals/${run.json().data.journalId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(journal.statusCode).toBe(200);
    const j = journal.json().data;
    expect(j.journalType).toBe('payroll');
    expect(Number(j.totalDebit)).toBeCloseTo(Number(j.totalCredit));
    // Dr side = gross + employer BPJS; Cr side = pph + (bpjs e/r + e/e) + net
    const expectedDebit =
      Number(run.json().data.totalGross) + Number(run.json().data.totalBpjsEmployer);
    expect(Number(j.totalDebit)).toBeCloseTo(expectedDebit);
  });

  it('re-running a period is refused', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'enterprise');
    await app.inject({
      method: 'POST',
      url: '/v1/hr/employees',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'Sole', ptkp_status: 'TK/0', basic_salary: '5000000' }
    });
    const period = await app.inject({
      method: 'POST',
      url: '/v1/hr/payroll/periods',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { year: 2025, month: 2 }
    });
    const periodId = period.json().data.id;
    const first = await app.inject({
      method: 'POST',
      url: `/v1/hr/payroll/periods/${periodId}/run`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: 'POST',
      url: `/v1/hr/payroll/periods/${periodId}/run`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(second.statusCode).toBe(400);
  });

  it('rejects running with zero active employees', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'enterprise');
    const period = await app.inject({
      method: 'POST',
      url: '/v1/hr/payroll/periods',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { year: 2025, month: 3 }
    });
    const res = await app.inject({
      method: 'POST',
      url: `/v1/hr/payroll/periods/${period.json().data.id}/run`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/no active employees/i);
  });

  it('refuses to post payroll if the target fiscal period is closed', async () => {
    const app = await getApp();
    const owner = await bootstrapTenant('OWNER', 'enterprise');
    await app.inject({
      method: 'POST',
      url: '/v1/hr/employees',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'X', basic_salary: '5000000' }
    });

    // Trigger a sale to create a current fiscal period, then close it.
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
    await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outlet.json().data.id, shift_id: shift.json().data.id,
        items: [{ product_id: product.json().data.id, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });

    // Close the current fiscal period.
    const periods = await app.inject({
      method: 'GET',
      url: '/v1/finance/fiscal-periods',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const fp = periods.json().data[0];
    await app.inject({
      method: 'POST',
      url: `/v1/finance/periods/${fp.id}/close`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });

    // Try to run payroll for the same month — refused.
    const period = await app.inject({
      method: 'POST',
      url: '/v1/hr/payroll/periods',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { year: fp.year, month: fp.month }
    });
    const run = await app.inject({
      method: 'POST',
      url: `/v1/hr/payroll/periods/${period.json().data.id}/run`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(run.statusCode).toBe(409);
    expect(run.json().error.code).toBe('PERIOD_CLOSED');
  });
});
