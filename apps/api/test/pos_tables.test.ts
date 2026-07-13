import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Dine-in tables + order_session. State machine + session-gated table release.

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

  return { app, owner, outletId, shiftId, productId };
}

describe('POS — Tables + Sessions (§6.4.2 / §6.4.4)', () => {
  it('creates a table available by default; seat opens a session', async () => {
    const { app, owner, outletId } = await setup();
    const created = await app.inject({
      method: 'POST',
      url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T1', label: 'Window 1', capacity: 4 }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.status).toBe('available');
    const tableId = created.json().data.id;

    const seat = await app.inject({
      method: 'POST',
      url: `/v1/pos/tables/${tableId}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { pax: 3 }
    });
    expect(seat.statusCode).toBe(201);
    expect(seat.json().data.table.status).toBe('occupied');
    expect(seat.json().data.table.currentSessionId).toBe(seat.json().data.session.id);
    expect(seat.json().data.session.status).toBe('open');
    expect(seat.json().data.session.pax).toBe(3);
  });

  it('rejects seating a non-available table', async () => {
    const { app, owner, outletId } = await setup();
    const table = await app.inject({
      method: 'POST',
      url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T2' }
    });
    await app.inject({
      method: 'POST',
      url: `/v1/pos/tables/${table.json().data.id}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    const second = await app.inject({
      method: 'POST',
      url: `/v1/pos/tables/${table.json().data.id}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(second.statusCode).toBe(400);
    expect(second.json().error.code).toBe('VALIDATION');
  });

  it('commit attaches session_id; session bill aggregates all its tx', async () => {
    const { app, owner, outletId, shiftId, productId } = await setup();
    const table = await app.inject({
      method: 'POST',
      url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T3' }
    });
    const seat = await app.inject({
      method: 'POST',
      url: `/v1/pos/tables/${table.json().data.id}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { pax: 2 }
    });
    const sessionId = seat.json().data.session.id;

    // Two commits on the same session (split-bill light: 2 separate paid txns)
    for (let i = 0; i < 2; i++) {
      const commit = await app.inject({
        method: 'POST',
        url: '/v1/pos/transactions:commit',
        headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
        payload: {
          outlet_id: outletId,
          shift_id: shiftId,
          session_id: sessionId,
          items: [{ product_id: productId, qty: '1' }],
          payment: { method: 'cash', amount: '50000' }
        }
      });
      expect(commit.statusCode).toBe(201);
      expect(commit.json().data.sessionId).toBe(sessionId);
    }

    const bill = await app.inject({
      method: 'GET',
      url: `/v1/pos/sessions/${sessionId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(bill.statusCode).toBe(200);
    expect(bill.json().data.transactions).toHaveLength(2);
    expect(Number(bill.json().data.sessionTotal)).toBeCloseTo(100000);
  });

  it('release closes the session and marks the table dirty', async () => {
    const { app, owner, outletId, shiftId, productId } = await setup();
    const table = await app.inject({
      method: 'POST', url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T4' }
    });
    const seat = await app.inject({
      method: 'POST', url: `/v1/pos/tables/${table.json().data.id}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    const sessionId = seat.json().data.session.id;

    await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId, shift_id: shiftId, session_id: sessionId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });

    const release = await app.inject({
      method: 'POST', url: `/v1/pos/tables/${table.json().data.id}/release`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(release.statusCode).toBe(200);
    expect(release.json().data.status).toBe('dirty');
    expect(release.json().data.currentSessionId).toBeNull();

    const sessionAfter = await app.inject({
      method: 'GET', url: `/v1/pos/sessions/${sessionId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(sessionAfter.json().data.status).toBe('closed');

    // dirty → clean → available
    const clean = await app.inject({
      method: 'POST', url: `/v1/pos/tables/${table.json().data.id}/clean`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    expect(clean.json().data.status).toBe('available');
  });

  it('rejects commit with a closed session', async () => {
    const { app, owner, outletId, shiftId, productId } = await setup();
    const table = await app.inject({
      method: 'POST', url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T5' }
    });
    const seat = await app.inject({
      method: 'POST', url: `/v1/pos/tables/${table.json().data.id}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });
    const sessionId = seat.json().data.session.id;

    // No transactions yet → release allowed → session closed.
    await app.inject({
      method: 'POST', url: `/v1/pos/tables/${table.json().data.id}/release`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });

    const commit = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId, shift_id: shiftId, session_id: sessionId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(commit.statusCode).toBe(400);
    expect(commit.json().error.code).toBe('VALIDATION');
  });

  it('rejects session_id from a different outlet', async () => {
    const { app, owner, outletId, shiftId, productId } = await setup();
    // Make a session at THIS outlet then attempt to commit it with a different outlet.
    const table = await app.inject({
      method: 'POST', url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T6' }
    });
    const seat = await app.inject({
      method: 'POST', url: `/v1/pos/tables/${table.json().data.id}/seat`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {}
    });

    const otherOutlet = await app.inject({
      method: 'POST', url: '/v1/pos/outlets',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { code: `OUT-OTH-${idGen().slice(-4)}`, name: 'Other' }
    });

    const commit = await app.inject({
      method: 'POST', url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: otherOutlet.json().data.id,
        shift_id: shiftId, session_id: seat.json().data.session.id,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      }
    });
    expect(commit.statusCode).toBe(400);
    expect(commit.json().error.code).toBe('VALIDATION');
    expect(commit.json().error.message).toMatch(/different outlet/);
  });
});
