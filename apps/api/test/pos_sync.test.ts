import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Offline-first sync — POST /v1/pos/sync/operations + GET /v1/pos/sync/snapshot.

async function setupBase() {
  const app = await getApp();
  const owner = await bootstrapTenant('OWNER', 'pro');
  const outlet = await app.inject({
    method: 'POST', url: '/v1/pos/outlets',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { code: `OUT-${idGen().slice(-4)}`, name: 'Main' }
  });
  const product = await app.inject({
    method: 'POST', url: '/v1/master/products',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { name: 'Latte', sku: `LAT-${idGen().slice(-6)}`, base_price: '50000' }
  });
  return { app, owner, outletId: outlet.json().data.id, productId: product.json().data.id };
}

describe('POS — /sync/operations (§6.8)', () => {
  it('processes mixed op batch (shift.open + transaction.create)', async () => {
    const { app, owner, outletId, productId } = await setupBase();

    const shiftOpId = `SHIFT_${idGen()}`;
    const txOpId = `TX_${idGen()}`;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/operations',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        device_id: 'DEV_TEST',
        ops: [
          {
            client_op_id: shiftOpId,
            type: 'shift.open',
            payload: { outlet_id: outletId, opening_float: '100000' }
          },
          {
            client_op_id: txOpId,
            type: 'transaction.create',
            payload: {
              outlet_id: outletId,
              // shift_id filled below — we'd normally know the shift id locally,
              // but to test the API we substitute via a follow-up batch.
              shift_id: 'placeholder',
              items: [{ product_id: productId, qty: '1' }],
              payment: { method: 'cash', amount: '50000' }
            }
          }
        ]
      }
    });
    expect(res.statusCode).toBe(200);
    const results = res.json().data.results;
    expect(results).toHaveLength(2);
    expect(results[0].status).toBe('ok');
    expect(results[0].server_state.shift_id).toBeTruthy();
    // Second op fails because shift_id is placeholder — caller should retry
    // with the real id. Conflict-style surfacing is what we test here.
    expect(results[1].status === 'conflict' || results[1].status === 'error').toBe(true);
  });

  it('replays cached response on duplicate client_op_id', async () => {
    const { app, owner, outletId } = await setupBase();
    const opId = `OP_${idGen()}`;

    const first = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/operations',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        ops: [{
          client_op_id: opId,
          type: 'shift.open',
          payload: { outlet_id: outletId, opening_float: '50000' }
        }]
      }
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.results[0].status).toBe('ok');
    const firstShiftId = first.json().data.results[0].server_state.shift_id;

    // Same client_op_id → cached replay (NOT a second insert).
    const second = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/operations',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        ops: [{
          client_op_id: opId,
          type: 'shift.open',
          payload: { outlet_id: outletId, opening_float: '50000' }
        }]
      }
    });
    expect(second.json().data.results[0].status).toBe('replay');
    expect(second.json().data.results[0].server_state.shift_id).toBe(firstShiftId);

    // Only ONE shift was created.
    const shifts = await app.inject({
      method: 'GET', url: '/v1/pos/shifts',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(shifts.json().data).toHaveLength(1);
  });

  it('surfaces SHIFT_ALREADY_OPEN as a conflict', async () => {
    const { app, owner, outletId } = await setupBase();
    // Open one shift normally.
    await app.inject({
      method: 'POST', url: '/v1/pos/shifts:open',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, opening_float: '0' }
    });
    // Try to open another via sync.
    const res = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/operations',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        ops: [{
          client_op_id: `OP_${idGen()}`,
          type: 'shift.open',
          payload: { outlet_id: outletId, opening_float: '0' }
        }]
      }
    });
    const result = res.json().data.results[0];
    expect(result.status).toBe('conflict');
    expect(result.conflict.type).toBe('SHIFT_ALREADY_OPEN');
  });

  it('rejects unsupported op types per-op (not at the batch level)', async () => {
    const { app, owner, outletId } = await setupBase();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/operations',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        ops: [
          { client_op_id: `OP_${idGen()}`, type: 'foo.unsupported', payload: {} },
          { client_op_id: `OP_${idGen()}`, type: 'shift.open', payload: { outlet_id: outletId } }
        ]
      }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.results[0].status).toBe('error');
    expect(res.json().data.results[1].status).toBe('ok');
  });

  it('ops batch is capped at 200', async () => {
    const { app, owner, outletId } = await setupBase();
    const ops = Array.from({ length: 201 }, () => ({
      client_op_id: `OP_${idGen()}`,
      type: 'shift.open',
      payload: { outlet_id: outletId }
    }));
    const res = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/operations',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { ops }
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('POS — /sync/snapshot (§6.8.6)', () => {
  it('returns outlet + products + customers + tables + balances for a fresh device', async () => {
    const { app, owner, outletId, productId } = await setupBase();
    // Add a customer + a table so the snapshot has more than just products.
    await app.inject({
      method: 'POST', url: '/v1/master/customers',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { name: 'PT X' }
    });
    await app.inject({
      method: 'POST', url: '/v1/pos/tables',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { outlet_id: outletId, code: 'T1' }
    });

    const res = await app.inject({
      method: 'GET',
      url: `/v1/pos/sync/snapshot?outlet_id=${outletId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.outlet.id).toBe(outletId);
    expect(d.version).toBeGreaterThan(0);
    expect(d.products.find((p: { id: string }) => p.id === productId)).toBeTruthy();
    expect(d.customers).toHaveLength(1);
    expect(d.tables).toHaveLength(1);
  });

  it('rejects without outlet_id', async () => {
    const { app, owner } = await setupBase();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/pos/sync/snapshot',
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(res.statusCode).toBe(400);
  });
});
