import { describe, expect, it } from 'vitest';
import { bootstrapTenant, getApp, idGen } from './_helpers.js';

// Sprint 6 — refund + KDS + sync API.

async function setupShiftAndProduct() {
  const app = await getApp();
  const owner = await bootstrapTenant('OWNER', 'pro');

  const outlet = await app.inject({
    method: 'POST',
    url: '/v1/pos/outlets',
    headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
    payload: { code: `O-${idGen().slice(-4)}`, name: 'Out' }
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
  return {
    app,
    owner,
    outletId,
    shiftId,
    productId: product.json().data.id
  };
}

describe('Refund — Sprint 6', () => {
  it('refunds a transaction and posts a balanced reversing journal', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();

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
    const tx = commit.json().data;
    const txId = tx.id;
    const txItemId = tx.items[0].id;

    const refund = await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/refund`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        items: [{ transaction_item_id: txItemId, qty: '1', return_to_stock: false }],
        reason: 'customer changed mind'
      }
    });
    expect(refund.statusCode).toBe(201);
    const refundData = refund.json().data;
    expect(refundData.new_transaction_status).toBe('partial_refunded');
    expect(Number(refundData.totalAmount)).toBeCloseTo(50000);

    // Reversing journal must exist + balance.
    const journals = await app.inject({
      method: 'GET',
      url: `/v1/finance/journals?source_id=${refundData.id}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(journals.statusCode).toBe(200);
    const journal = journals.json().data[0];
    expect(journal).toBeTruthy();
    expect(journal.journalType).toBe('reversing');
    expect(Number(journal.totalDebit)).toBeCloseTo(Number(journal.totalCredit));
    expect(Number(journal.totalDebit)).toBeCloseTo(50000);
  });

  it('full refund flips status to "refunded"', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();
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
    const txItemId = commit.json().data.items[0].id;

    const refund = await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${txId}/refund`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        items: [{ transaction_item_id: txItemId, qty: '1' }]
      }
    });
    expect(refund.statusCode).toBe(201);
    expect(refund.json().data.new_transaction_status).toBe('refunded');
  });

  it('rejects refund qty greater than original line qty', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();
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
    const txItemId = commit.json().data.items[0].id;
    const refund = await app.inject({
      method: 'POST',
      url: `/v1/pos/transactions/${commit.json().data.id}/refund`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { items: [{ transaction_item_id: txItemId, qty: '5' }] }
    });
    expect(refund.statusCode).toBe(400);
  });
});

describe('KDS — Sprint 6', () => {
  it('emits a ticket per item on commit and lists it as pending', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();

    await app.inject({
      method: 'POST',
      url: '/v1/pos/transactions:commit',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: {
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '2', notes: 'tanpa gula' }],
        payment: { method: 'cash', amount: '100000' }
      }
    });

    const tickets = await app.inject({
      method: 'GET',
      url: `/v1/pos/kds/tickets?outlet_id=${outletId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(tickets.statusCode).toBe(200);
    expect(tickets.json().data.length).toBeGreaterThanOrEqual(1);
    expect(tickets.json().data[0].status).toBe('fired');
  });

  it('transitions through in_progress → ready', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();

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
    const tickets = await app.inject({
      method: 'GET',
      url: `/v1/pos/kds/tickets?outlet_id=${outletId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    const ticketId = tickets.json().data[0].id;

    const inprog = await app.inject({
      method: 'POST',
      url: `/v1/pos/kds/tickets/${ticketId}/transitions`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { to: 'in_progress' }
    });
    expect(inprog.statusCode).toBe(200);
    expect(inprog.json().data.status).toBe('in_progress');

    const ready = await app.inject({
      method: 'POST',
      url: `/v1/pos/kds/tickets/${ticketId}/transitions`,
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { to: 'ready' }
    });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().data.readyAt).toBeTruthy();

    // Default GET filters out non-pending tickets — ready ticket should be hidden now.
    const stillPending = await app.inject({
      method: 'GET',
      url: `/v1/pos/kds/tickets?outlet_id=${outletId}`,
      headers: { authorization: `Bearer ${owner.token}` }
    });
    expect(stillPending.json().data.find((t: { id: string }) => t.id === ticketId)).toBeUndefined();
  });
});

describe('Sync — Sprint 6 (§6.8)', () => {
  it('commits a batch and replays it idempotently when re-submitted', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();

    const clientIdA = `01J${idGen().slice(-23)}`;
    const clientIdB = `01J${idGen().slice(-23)}`;
    const batch = [clientIdA, clientIdB].map((cid) => ({
      client_id: cid,
      outlet_id: outletId,
      shift_id: shiftId,
      items: [{ product_id: productId, qty: '1' }],
      payment: { method: 'cash', amount: '50000' }
    }));

    const first = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/transactions',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { batch }
    });
    expect(first.statusCode).toBe(200);
    const r1 = first.json().data.results;
    expect(r1).toHaveLength(2);
    expect(r1.every((r: { status: string }) => r.status === 'committed')).toBe(true);

    // Re-submit the same batch — must all come back as `replay`, NOT 'committed'.
    const second = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/transactions',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { batch }
    });
    expect(second.statusCode).toBe(200);
    const r2 = second.json().data.results;
    expect(r2.every((r: { status: string }) => r.status === 'replay')).toBe(true);
    // Same transaction_ids both times.
    for (let i = 0; i < r1.length; i++) {
      expect(r2[i].transaction_id).toBe(r1[i].transaction_id);
    }
  });

  it('returns per-row errors without aborting the whole batch', async () => {
    const { app, owner, outletId, shiftId, productId } = await setupShiftAndProduct();

    const batch = [
      // valid
      {
        client_id: `01J${idGen().slice(-23)}`,
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '1' }],
        payment: { method: 'cash', amount: '50000' }
      },
      // invalid: insufficient payment
      {
        client_id: `01J${idGen().slice(-23)}`,
        outlet_id: outletId,
        shift_id: shiftId,
        items: [{ product_id: productId, qty: '5' }],
        payment: { method: 'cash', amount: '1000' }
      }
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/v1/pos/sync/transactions',
      headers: { authorization: `Bearer ${owner.token}`, 'idempotency-key': idGen() },
      payload: { batch }
    });
    expect(res.statusCode).toBe(200);
    const results = res.json().data.results;
    expect(results[0].status).toBe('committed');
    expect(results[1].status).toBe('error');
    expect(results[1].code).toBe('PAYMENT_INSUFFICIENT');
  });
});
