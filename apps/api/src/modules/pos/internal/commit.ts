import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, sql, count } from 'drizzle-orm';
import { newId } from '@kasiros/ids';
import {
  outlets,
  shifts,
  posTransactions,
  posTransactionItems,
  payments,
  products,
  recipes,
  recipeIngredients,
  ingredients,
  ingredientWarehouseBalances,
  stockMovements,
  warehouses,
  chartOfAccounts,
  journals,
  journalLines,
  kdsTickets,
  customers,
  orderSessions
} from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { enqueueEvent } from '../../../lib/events.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';
import { allocateFefo } from '../../../lib/fefo.js';
import { assignNextFaktur } from '../../finance/internal/nsfp.js';

// POST /v1/pos/transactions:commit (online) and used by /v1/pos/sync/transactions
// (offline-replay). Per TECHNICAL_DESIGN §10.1, single Postgres tx for the whole
// commit pipeline.

export type CommitItem = {
  product_id: string;
  qty: string;
  unit_price?: string;
  notes?: string;
};

export type PaymentInput = {
  method?: string;
  amount: string;
  reference?: string;
};

export type CommitInput = {
  outlet_id: string;
  shift_id: string;
  warehouse_id?: string;
  client_id?: string;        // device-generated ULID for sync idempotency (§6.8)
  customer_id?: string;      // optional master.customer attachment (NPWP capture, refund attribution)
  session_id?: string;       // optional order_session — dine-in flow; tx is then visible on the session's bill
  items: CommitItem[];
  /** Multi-method split allowed. Single-payment legacy callers may pass `payment` instead. */
  payments?: PaymentInput[];
  payment?: PaymentInput;    // legacy single-payment shorthand
  /** Optional service-charge override (else uses outlet.service_charge_pct). 0..100 */
  service_charge_pct?: string;
  /** Absolute discount in IDR — applied at the transaction level. */
  discount_amount?: string;
  notes?: string;
};

export type CommitResult = {
  ok: true;
  replay: boolean;                                                  // true if matched an existing client_id
  transaction: typeof posTransactions.$inferSelect;
  items: typeof posTransactionItems.$inferSelect[];
  payments: typeof payments.$inferSelect[];
};

export type CommitError = {
  ok: false;
  code:
    | 'OUTLET_NOT_FOUND'
    | 'SHIFT_NOT_FOUND'
    | 'SHIFT_CLOSED'
    | 'PRODUCT_NOT_FOUND'
    | 'PAYMENT_INSUFFICIENT'
    | 'STOCK_NEGATIVE'
    | 'PERIOD_CLOSED'
    | 'VALIDATION';
  message: string;
  details?: Record<string, unknown>;
};

export async function commitTransaction(
  db: NodePgDatabase,
  tenantId: string,
  actor: { sub: string; rol: readonly string[] },
  ip: string | undefined,
  userAgent: string | undefined,
  input: CommitInput
): Promise<CommitResult | CommitError> {
  if (!input.items?.length) return { ok: false, code: 'VALIDATION', message: 'items[] is required' };

  // Normalize payment input: either `payments: [{...}]` or legacy `payment: {...}`.
  const paymentList: PaymentInput[] =
    input.payments && input.payments.length > 0
      ? input.payments
      : input.payment
        ? [input.payment]
        : [];
  if (paymentList.length === 0) {
    return { ok: false, code: 'VALIDATION', message: 'payments[] or payment.amount is required' };
  }
  for (const p of paymentList) {
    if (!p.amount || Number(p.amount) <= 0) {
      return { ok: false, code: 'VALIDATION', message: 'every payment must have amount > 0' };
    }
  }

  // Sync replay: if a tx with this client_id already exists for the tenant, return it.
  if (input.client_id) {
    const [existing] = await db
      .select()
      .from(posTransactions)
      .where(and(eq(posTransactions.tenantId, tenantId), eq(posTransactions.clientId, input.client_id)))
      .limit(1);
    if (existing) {
      const existingItems = await db
        .select()
        .from(posTransactionItems)
        .where(eq(posTransactionItems.transactionId, existing.id));
      const existingPayments = await db
        .select()
        .from(payments)
        .where(eq(payments.transactionId, existing.id));
      return {
        ok: true,
        replay: true,
        transaction: existing,
        items: existingItems,
        payments: existingPayments
      };
    }
  }

  // 1. Validate outlet + shift open
  const [outlet] = await db
    .select()
    .from(outlets)
    .where(and(eq(outlets.id, input.outlet_id), eq(outlets.tenantId, tenantId)))
    .limit(1);
  if (!outlet) return { ok: false, code: 'OUTLET_NOT_FOUND', message: 'Outlet not found' };

  const [shift] = await db
    .select()
    .from(shifts)
    .where(and(eq(shifts.id, input.shift_id), eq(shifts.tenantId, tenantId)))
    .limit(1);
  if (!shift) return { ok: false, code: 'SHIFT_NOT_FOUND', message: 'Shift not found' };
  if (shift.status !== 'open') return { ok: false, code: 'SHIFT_CLOSED', message: 'shift is closed' };

  // Optional session attachment. The session must be open, belong to the tenant,
  // and (if it has a table) match the commit's outlet — protects against the
  // race where two cashiers seat the same table at adjacent outlets.
  if (input.session_id) {
    const [session] = await db
      .select()
      .from(orderSessions)
      .where(and(eq(orderSessions.id, input.session_id), eq(orderSessions.tenantId, tenantId)))
      .limit(1);
    if (!session) {
      return { ok: false, code: 'VALIDATION', message: `session not found: ${input.session_id}` };
    }
    if (session.status !== 'open') {
      return { ok: false, code: 'VALIDATION', message: `session is ${session.status}, cannot accept new transactions` };
    }
    if (session.outletId !== input.outlet_id) {
      return { ok: false, code: 'VALIDATION', message: 'session belongs to a different outlet' };
    }
  }

  // Optional customer attachment. Validate ownership; reject silently-bad ids
  // so a typo doesn't end up on a tx (which would break e-Faktur CSV joins).
  // Also surface the NPWP so we can assign a faktur number after the tx insert.
  let customerNpwp: string | null = null;
  if (input.customer_id) {
    const [customer] = await db
      .select({ id: customers.id, npwp: customers.npwp })
      .from(customers)
      .where(and(eq(customers.id, input.customer_id), eq(customers.tenantId, tenantId)))
      .limit(1);
    if (!customer) {
      return { ok: false, code: 'VALIDATION', message: `customer not found: ${input.customer_id}` };
    }
    customerNpwp = customer.npwp ?? null;
  }
  if (shift.outletId !== input.outlet_id) {
    return { ok: false, code: 'VALIDATION', message: 'shift does not belong to this outlet' };
  }

  // 2. Snapshot product info, compute totals
  let subtotal = 0;
  let taxTotal = 0;
  const taxRate = Number(outlet.defaultTaxRate);
  const itemsForInsert: typeof posTransactionItems.$inferInsert[] = [];

  for (const i of input.items) {
    const [product] = await db
      .select()
      .from(products)
      .where(and(eq(products.id, i.product_id), eq(products.tenantId, tenantId)))
      .limit(1);
    if (!product) return { ok: false, code: 'PRODUCT_NOT_FOUND', message: `Product not found: ${i.product_id}` };

    const qty = Number(i.qty);
    const unitPrice = Number(i.unit_price ?? product.basePrice);
    const lineSubtotal = qty * unitPrice;
    const taxAmount = lineSubtotal - lineSubtotal / (1 + taxRate / 100);
    const lineTotal = lineSubtotal;

    subtotal += lineSubtotal - taxAmount;
    taxTotal += taxAmount;

    itemsForInsert.push({
      transactionId: '',
      tenantId,
      productId: product.id,
      sku: product.sku,
      name: product.name,
      qty: i.qty,
      unit: 'pcs',
      unitPrice: String(unitPrice),
      lineSubtotal: String(lineSubtotal),
      taxRate: String(taxRate),
      taxInclusive: true,
      taxAmount: String(taxAmount),
      lineTotal: String(lineTotal),
      notes: i.notes
    });
  }

  // ── Service charge + discount (transaction-level) ──────────────────────
  const serviceChargeRate = Number(
    input.service_charge_pct ?? outlet.serviceChargePct ?? '0'
  );
  // Service charge is on the tax-exclusive subtotal (the standard Indonesian convention).
  const serviceCharge = subtotal * (serviceChargeRate / 100);
  const discountAmount = Math.max(0, Number(input.discount_amount ?? '0'));
  if (discountAmount > subtotal) {
    return {
      ok: false,
      code: 'VALIDATION',
      message: 'discount cannot exceed subtotal',
      details: { discount: discountAmount, subtotal }
    };
  }
  const grandTotal = subtotal + serviceCharge - discountAmount + taxTotal;

  const paid = paymentList.reduce((sum, p) => sum + Number(p.amount), 0);
  if (paid + 1e-6 < grandTotal) {
    return {
      ok: false,
      code: 'PAYMENT_INSUFFICIENT',
      message: 'sum of payments is less than grand_total',
      details: { required: grandTotal, paid, payments: paymentList.length }
    };
  }
  const changeDue = paid - grandTotal;

  // 3. Receipt number — per-(outlet, day) counter (Sprint 6 will swap for pre-allocated blocks)
  const today = new Date();
  const dayKey =
    today.getUTCFullYear() * 10000 +
    (today.getUTCMonth() + 1) * 100 +
    today.getUTCDate();
  const txCount = await db
    .select({ n: count() })
    .from(posTransactions)
    .where(
      and(
        eq(posTransactions.tenantId, tenantId),
        eq(posTransactions.outletId, input.outlet_id),
        sql`(EXTRACT(YEAR FROM ${posTransactions.createdAt}) * 10000 + EXTRACT(MONTH FROM ${posTransactions.createdAt}) * 100 + EXTRACT(DAY FROM ${posTransactions.createdAt})) = ${dayKey}`
      )
    );
  const seq = (txCount[0]?.n ?? 0) + 1;
  const receiptNumber = `${dayKey}-${outlet.code}-${String(seq).padStart(5, '0')}`;

  // 4. Insert transaction header (use client_id as the row id when supplied)
  const txId = input.client_id ?? newId();
  const [tx] = await db
    .insert(posTransactions)
    .values({
      id: txId,
      tenantId,
      outletId: input.outlet_id,
      shiftId: input.shift_id,
      clientId: input.client_id,
      customerId: input.customer_id,
      sessionId: input.session_id,
      receiptNumber,
      status: 'paid',
      orderType: 'dine_in',
      subtotal: String(subtotal),
      serviceCharge: String(serviceCharge),
      discountTotal: String(discountAmount),
      taxTotal: String(taxTotal),
      grandTotal: String(grandTotal),
      paidTotal: String(paid),
      changeDue: String(changeDue),
      paidAt: new Date(),
      notes: input.notes
    })
    .returning();

  // 4b. NSFP faktur assignment. Only when the customer has an NPWP AND PPN
  // was actually charged on the sale — walk-in transactions and zero-PPN
  // tickets don't need a faktur number.
  let assignedFakturNo: string | null = null;
  if (customerNpwp && taxTotal > 0) {
    const assignment = await assignNextFaktur(db, tenantId);
    if (assignment) {
      assignedFakturNo = assignment.fakturNo;
      await db
        .update(posTransactions)
        .set({ fakturPajakNo: assignment.fakturNo })
        .where(eq(posTransactions.id, tx.id));
    }
    // If assignment is null (no active range with capacity), we still commit
    // the sale — financial safety > tax-form completeness. The e-Faktur CSV
    // will warn on missing NOMOR_FAKTUR; operator should top up the NSFP range.
  }

  // 5. Items + payments (one row per method)
  const insertedItems = await db
    .insert(posTransactionItems)
    .values(itemsForInsert.map((i) => ({ ...i, transactionId: tx.id })))
    .returning();

  const insertedPayments = await db
    .insert(payments)
    .values(
      paymentList.map((p) => ({
        transactionId: tx.id,
        tenantId,
        method: p.method ?? 'cash',
        amount: p.amount,
        amountIdr: p.amount,
        reference: p.reference,
        status: 'settled',
        settledAt: new Date()
      }))
    )
    .returning();

  // 6. KDS tickets — one per item, fired immediately on commit (no station routing yet)
  const ticketRows = insertedItems.map((item, idx) => ({
    id: newId(),
    tenantId,
    outletId: input.outlet_id,
    transactionId: tx.id,
    transactionItemId: item.id,
    productName: item.name,
    qty: item.qty,
    notes: item.notes,
    sequenceNumber: seq * 1000 + idx
  }));
  if (ticketRows.length > 0) {
    await db.insert(kdsTickets).values(ticketRows);
  }

  // 7. Stock decrement via recipe explosion
  if (input.warehouse_id) {
    const [warehouse] = await db
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.id, input.warehouse_id), eq(warehouses.tenantId, tenantId)))
      .limit(1);
    if (warehouse) {
      for (const item of insertedItems) {
        const [recipe] = await db
          .select()
          .from(recipes)
          .where(
            and(
              eq(recipes.tenantId, tenantId),
              eq(recipes.productId, item.productId),
              eq(recipes.status, 'active')
            )
          )
          .limit(1);
        if (!recipe) continue;

        const recipeItems = await db
          .select()
          .from(recipeIngredients)
          .where(eq(recipeIngredients.recipeId, recipe.id));

        for (const ri of recipeItems) {
          const totalQty = Number(item.qty) * Number(ri.qty) * (1 + Number(ri.wasteFactorPct) / 100);
          const qtyChange = `-${totalQty}`;
          const [ing] = await db
            .select()
            .from(ingredients)
            .where(eq(ingredients.id, ri.ingredientId))
            .limit(1);
          if (!ing) continue;

          const [movement] = await db.insert(stockMovements).values({
            tenantId,
            outletId: warehouse.outletId,
            warehouseId: warehouse.id,
            ingredientId: ing.id,
            movementType: 'out_sale',
            qtyChange,
            unitId: ing.stockUnitId,
            referenceType: 'transaction',
            referenceId: tx.id,
            performedBy: actor.sub
          }).returning();

          // FEFO allocation against active batches. Decrements batch.qty_remaining
          // and records per-batch alloc rows; if no batches exist (ingredient
          // never came in via a GRN), shortfall = totalQty and we fall back to
          // the balance path below for tracking. The balance update is always
          // applied — batch is an additional traceability layer, not a replacement.
          await allocateFefo(db, tenantId, ing.id, warehouse.id, totalQty, movement.id);

          await db
            .insert(ingredientWarehouseBalances)
            .values({
              tenantId,
              ingredientId: ing.id,
              warehouseId: warehouse.id,
              qtyOnHand: qtyChange,
              lastMovementAt: new Date()
            })
            .onConflictDoUpdate({
              target: [ingredientWarehouseBalances.ingredientId, ingredientWarehouseBalances.warehouseId],
              set: {
                qtyOnHand: sql`${ingredientWarehouseBalances.qtyOnHand} + ${qtyChange}`,
                lastMovementAt: new Date()
              }
            });
        }
      }
    }
  }

  // 8. Auto-journal
  //
  //   Dr Cash                            (sum of cash payments)
  //   Dr Bank/QRIS/E-wallet/etc.         (one per non-cash method)
  //   Dr Diskon Penjualan (contra-rev)   if discount > 0
  //       Cr Pendapatan Penjualan        (sales subtotal)
  //       Cr Pendapatan Service Charge   if service charge > 0
  //       Cr PPN Keluaran                if tax > 0
  //
  // The debit side groups payments by method (all settle into the same cash/clearing
  // account for now — per-method CoA mapping comes when banks are wired).
  const period = await getOrCreateFiscalPeriod(db, tenantId, today);
  if (isPeriodClosed(period)) {
    return { ok: false, code: 'PERIOD_CLOSED', message: `fiscal period ${period.year}-${period.month} is closed` };
  }
  const coaByCode = new Map<string, string>();
  const coaRows = await db
    .select()
    .from(chartOfAccounts)
    .where(eq(chartOfAccounts.tenantId, tenantId));
  for (const r of coaRows) coaByCode.set(r.code, r.id);
  const coaCash = coaByCode.get('1-1000');
  const coaSales = coaByCode.get('4-1000');
  const coaPpn = coaByCode.get('2-1100');
  const coaServiceCharge = coaByCode.get('4-1200');
  const coaDiscount = coaByCode.get('4-1300');

  if (coaCash && coaSales && coaPpn) {
    const journalRefSeq = newId().slice(-6);
    const [journal] = await db
      .insert(journals)
      .values({
        tenantId,
        periodId: period.id,
        outletId: input.outlet_id,
        journalType: 'sale',
        sourceType: 'transaction',
        sourceId: tx.id,
        referenceNo: `JR-${dayKey}-${journalRefSeq}`,
        date: today.toISOString().slice(0, 10),
        description: `Sale ${receiptNumber} (${paymentList.length} payment${paymentList.length === 1 ? '' : 's'})`,
        totalDebit: String(grandTotal + discountAmount),                // includes discount on Dr side
        totalCredit: String(grandTotal + discountAmount),               // and on Cr side via contra-revenue
        status: 'posted',
        postedAt: new Date(),
        postedBy: actor.sub
      })
      .returning();

    const lines: typeof journalLines.$inferInsert[] = [];

    // Debit side — one line per payment method (grouped by sum).
    const paymentByMethod = new Map<string, number>();
    for (const p of paymentList) {
      const method = p.method ?? 'cash';
      paymentByMethod.set(method, (paymentByMethod.get(method) ?? 0) + Number(p.amount));
    }
    for (const [method, amount] of paymentByMethod) {
      // For Sprint 5 the only Dr account is Kas (1-1000) regardless of method —
      // per-method mapping (qris→1-1200, etc.) belongs to the bank-reconciliation
      // sprint. The method is recorded on the `payment` row and as the journal
      // line description so the audit trail is preserved.
      // Change due never gets posted (it's cash given back, not revenue).
      const net = method === paymentList[paymentList.length - 1].method
        ? amount - changeDue
        : amount;
      if (net <= 0) continue;
      lines.push({
        journalId: journal.id,
        tenantId,
        accountId: coaCash,
        outletId: input.outlet_id,
        debit: String(net),
        credit: '0',
        description: `${method} payment for ${receiptNumber}`
      });
    }

    if (discountAmount > 0 && coaDiscount) {
      lines.push({
        journalId: journal.id,
        tenantId,
        accountId: coaDiscount,
        outletId: input.outlet_id,
        debit: String(discountAmount),
        credit: '0',
        description: 'Diskon penjualan'
      });
    }

    lines.push({
      journalId: journal.id,
      tenantId,
      accountId: coaSales,
      outletId: input.outlet_id,
      debit: '0',
      credit: String(subtotal),
      description: 'Sales revenue'
    });

    if (serviceCharge > 0 && coaServiceCharge) {
      lines.push({
        journalId: journal.id,
        tenantId,
        accountId: coaServiceCharge,
        outletId: input.outlet_id,
        debit: '0',
        credit: String(serviceCharge),
        description: 'Pendapatan service charge'
      });
    }

    if (taxTotal > 0) {
      lines.push({
        journalId: journal.id,
        tenantId,
        accountId: coaPpn,
        outletId: input.outlet_id,
        debit: '0',
        credit: String(taxTotal),
        description: 'PPN keluaran'
      });
    }
    await db.insert(journalLines).values(lines);
  }

  // 9. Outbox + audit
  await enqueueEvent(db, tenantId, 'pos.transaction.committed', {
    schema_version: 1,
    transaction_id: tx.id,
    outlet_id: input.outlet_id,
    total: String(grandTotal)
  });

  await recordAudit(db, tenantId, {
    actorId: actor.sub,
    actorRole: actor.rol[0] ?? 'UNKNOWN',
    action: 'pos.transaction.create',
    resourceType: 'pos_transaction',
    resourceId: tx.id,
    diff: {
      after: {
        outlet_id: input.outlet_id,
        grand_total: grandTotal,
        items: insertedItems.length,
        methods: insertedPayments.map((p) => p.method),
        service_charge: serviceCharge,
        discount: discountAmount,
        client_id: input.client_id
      }
    },
    ip,
    userAgent
  });

  const txWithFaktur = assignedFakturNo ? { ...tx, fakturPajakNo: assignedFakturNo } : tx;
  return { ok: true, replay: false, transaction: txWithFaktur, items: insertedItems, payments: insertedPayments };
}


export async function registerCommitRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/transactions:commit',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const body = request.body as CommitInput;
      if (!body?.outlet_id) return fail(reply, ERROR_CODES.VALIDATION, 'outlet_id is required');
      if (!body.shift_id) return fail(reply, ERROR_CODES.VALIDATION, 'shift_id is required');

      const result = await commitTransaction(
        request.db,
        request.tenantId,
        { sub: request.user!.sub, rol: request.user!.rol },
        request.ip,
        request.headers['user-agent'],
        body
      );

      if (!result.ok) {
        const codeMap: Record<CommitError['code'], typeof ERROR_CODES[keyof typeof ERROR_CODES]> = {
          OUTLET_NOT_FOUND: ERROR_CODES.NOT_FOUND,
          SHIFT_NOT_FOUND: ERROR_CODES.NOT_FOUND,
          SHIFT_CLOSED: ERROR_CODES.SHIFT_CLOSED,
          PRODUCT_NOT_FOUND: ERROR_CODES.NOT_FOUND,
          PAYMENT_INSUFFICIENT: ERROR_CODES.VALIDATION,
          STOCK_NEGATIVE: ERROR_CODES.INSUFFICIENT_STOCK,
          PERIOD_CLOSED: ERROR_CODES.PERIOD_CLOSED,
          VALIDATION: ERROR_CODES.VALIDATION
        };
        return fail(reply, codeMap[result.code], result.message, result.details);
      }

      return reply.status(201).send({
        data: { ...result.transaction, items: result.items, payments: result.payments }
      });
    }
  );
}
