import type { FastifyInstance } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  ingredients,
  warehouses,
  stockMovements,
  ingredientWarehouseBalances,
  goodsReceipts,
  goodsReceiptLines,
  chartOfAccounts,
  journals,
  journalLines,
  suppliers,
  purchaseOrders,
  purchaseOrderLines,
  batches,
  stockMovementBatchAllocs
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { enqueueEvent } from '../../../lib/events.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';

// TECHNICAL_DESIGN §8.6 / §10.2 — Goods Receipt.
//
// Financial-safety scope: no PO / 3-way match / batch / FEFO (Sprint 8). A
// receipt = stock in at a unit cost. The parts that MUST be correct:
//   1. stock_movement (in_grn) + materialized balance, one tx (§8.1 no drift)
//   2. ingredient.weighted_avg_cost recomputed (moving-average, §8.6) — this
//      is the cost basis the next sale's COGS uses
//   3. purchase journal:
//        Dr 1-1500 Persediaan Bahan Baku   (subtotal)
//        Dr 1-1900 PPN Masukan             (if ppn > 0)
//            Cr 2-1000 Hutang Usaha        (terms = 'net')
//            Cr 1-1000 Kas                 (terms = 'cod')

type GrnLineInput = {
  ingredient_id?: string;
  warehouse_id?: string;
  qty?: string;
  unit_cost?: string;
  purchase_order_line_id?: string;     // optional 3-way link
  supplier_lot_no?: string;            // supplier's own batch reference
  manufacturing_date?: string;         // YYYY-MM-DD
  expiry_date?: string;                // YYYY-MM-DD — drives FEFO
};

export async function registerGoodsReceiptRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/goods-receipts',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        reference_no?: string;
        supplier_id?: string;            // optional master supplier
        supplier_name?: string;          // free-text fallback (back-compat)
        purchase_order_id?: string;      // optional 3-way link to a PO
        terms?: string;
        ppn_pct?: string;
        notes?: string;
        lines?: GrnLineInput[];
      };
      if (!body?.lines?.length) {
        return fail(reply, ERROR_CODES.VALIDATION, 'lines[] is required');
      }
      const terms = body.terms === 'net' ? 'net' : 'cod';
      const ppnPct = Math.max(0, Number(body.ppn_pct ?? '0'));

      // Validate every line up-front so we never partially apply a receipt.
      for (const l of body.lines) {
        if (!l.ingredient_id || !l.warehouse_id) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line needs ingredient_id + warehouse_id');
        }
        if (l.qty === undefined || Number(l.qty) <= 0) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line qty must be > 0');
        }
        if (l.unit_cost === undefined || Number(l.unit_cost) < 0) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line unit_cost must be >= 0');
        }
      }

      // ── Optional supplier + PO 3-way checks ─────────────────────────
      let resolvedSupplierId: string | null = null;
      if (body.supplier_id) {
        const [supplier] = await request.db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(
            and(
              eq(suppliers.id, body.supplier_id),
              eq(suppliers.tenantId, request.tenantId)
            )
          )
          .limit(1);
        if (!supplier) return fail(reply, ERROR_CODES.NOT_FOUND, 'Supplier not found');
        resolvedSupplierId = supplier.id;
      }

      let resolvedPoId: string | null = null;
      type PoLineSnapshot = { id: string; ingredient_id: string; qty_ordered: number; qty_received: number };
      const poLineSnapshots = new Map<string, PoLineSnapshot>();
      if (body.purchase_order_id) {
        const [po] = await request.db
          .select()
          .from(purchaseOrders)
          .where(
            and(
              eq(purchaseOrders.id, body.purchase_order_id),
              eq(purchaseOrders.tenantId, request.tenantId)
            )
          )
          .limit(1);
        if (!po) return fail(reply, ERROR_CODES.NOT_FOUND, 'Purchase order not found');
        if (po.status !== 'approved' && po.status !== 'partially_received') {
          return fail(reply, ERROR_CODES.VALIDATION,
            `cannot receive against a ${po.status} PO; approve it first`);
        }
        if (resolvedSupplierId && resolvedSupplierId !== po.supplierId) {
          return fail(reply, ERROR_CODES.VALIDATION,
            'supplier_id does not match the PO\'s supplier');
        }
        // If supplier wasn't passed, inherit from PO.
        resolvedSupplierId = resolvedSupplierId ?? po.supplierId;
        resolvedPoId = po.id;

        const poLines = await request.db
          .select()
          .from(purchaseOrderLines)
          .where(eq(purchaseOrderLines.purchaseOrderId, po.id));
        for (const pl of poLines) {
          poLineSnapshots.set(pl.id, {
            id: pl.id,
            ingredient_id: pl.ingredientId,
            qty_ordered: Number(pl.qtyOrdered),
            qty_received: Number(pl.qtyReceived)
          });
        }

        // 3-way per-line validation: every line MUST reference a PO line on
        // this PO, the ingredient must match, and qty + already-received
        // must not exceed qty_ordered.
        const perLineReceive = new Map<string, number>();
        for (const l of body.lines) {
          if (!l.purchase_order_line_id) {
            return fail(reply, ERROR_CODES.VALIDATION,
              'when purchase_order_id is set, every line needs purchase_order_line_id');
          }
          const pl = poLineSnapshots.get(l.purchase_order_line_id);
          if (!pl) {
            return fail(reply, ERROR_CODES.VALIDATION,
              `unknown purchase_order_line_id: ${l.purchase_order_line_id}`);
          }
          if (pl.ingredient_id !== l.ingredient_id) {
            return fail(reply, ERROR_CODES.VALIDATION,
              'ingredient_id does not match the PO line');
          }
          const planned = (perLineReceive.get(pl.id) ?? 0) + Number(l.qty);
          if (planned + pl.qty_received > pl.qty_ordered + 1e-6) {
            return fail(reply, ERROR_CODES.VALIDATION,
              `over-receipt on PO line ${pl.id}: ordered ${pl.qty_ordered}, already received ${pl.qty_received}, attempting ${planned}`,
              { ordered: pl.qty_ordered, received: pl.qty_received, attempted: planned });
          }
          perLineReceive.set(pl.id, planned);
        }
      }

      let subtotal = 0;
      for (const l of body.lines) subtotal += Number(l.qty) * Number(l.unit_cost);
      const ppnAmount = subtotal * (ppnPct / 100);
      const total = subtotal + ppnAmount;

      // goods_receipt is append-only (no UPDATE grant). Pre-generate the id so
      // we can post the journal FIRST (sourceId = grnId) and then insert the
      // receipt row exactly once with journalId already set.
      const grnId = newId();
      const today = new Date();
      const period = await getOrCreateFiscalPeriod(request.db, request.tenantId, today);
      if (isPeriodClosed(period)) {
        return fail(reply, ERROR_CODES.PERIOD_CLOSED, `fiscal period ${period.year}-${period.month} is closed`);
      }
      const coaRows = await request.db
        .select()
        .from(chartOfAccounts)
        .where(eq(chartOfAccounts.tenantId, request.tenantId));
      const coa = new Map(coaRows.map((r) => [r.code, r.id]));
      const coaInventory = coa.get('1-1500');
      const coaPpnIn = coa.get('1-1900');
      const coaCounter = terms === 'net' ? coa.get('2-1000') : coa.get('1-1000');

      let journalId: string | null = null;
      if (coaInventory && coaCounter) {
        const dayKey =
          today.getUTCFullYear() * 10000 +
          (today.getUTCMonth() + 1) * 100 +
          today.getUTCDate();
        const [journal] = await request.db
          .insert(journals)
          .values({
            tenantId: request.tenantId,
            periodId: period.id,
            journalType: 'purchase',
            sourceType: 'goods_receipt',
            sourceId: grnId,
            referenceNo: `JP-${dayKey}-${newId().slice(-6)}`,
            date: today.toISOString().slice(0, 10),
            description: `Goods receipt ${body.reference_no ?? grnId}`,
            totalDebit: String(total),
            totalCredit: String(total),
            status: 'posted',
            postedAt: new Date(),
            postedBy: request.user!.sub
          })
          .returning();
        journalId = journal.id;

        const jLines: typeof journalLines.$inferInsert[] = [
          {
            journalId: journal.id,
            tenantId: request.tenantId,
            accountId: coaInventory,
            debit: String(subtotal),
            credit: '0',
            description: 'Persediaan bahan baku'
          },
          {
            journalId: journal.id,
            tenantId: request.tenantId,
            accountId: coaCounter,
            debit: '0',
            credit: String(total),
            description: terms === 'net' ? 'Hutang usaha' : 'Kas (COD)'
          }
        ];
        if (ppnAmount > 0 && coaPpnIn) {
          jLines.push({
            journalId: journal.id,
            tenantId: request.tenantId,
            accountId: coaPpnIn,
            debit: String(ppnAmount),
            credit: '0',
            description: 'PPN masukan'
          });
        }
        await request.db.insert(journalLines).values(jLines);
      }

      const [grn] = await request.db
        .insert(goodsReceipts)
        .values({
          id: grnId,
          tenantId: request.tenantId,
          referenceNo: body.reference_no,
          supplierName: body.supplier_name,
          supplierId: resolvedSupplierId,
          purchaseOrderId: resolvedPoId,
          terms,
          subtotal: String(subtotal),
          ppnAmount: String(ppnAmount),
          total: String(total),
          journalId,
          notes: body.notes,
          receivedBy: request.user!.sub
        })
        .returning();

      for (const l of body.lines) {
        const [warehouse] = await request.db
          .select()
          .from(warehouses)
          .where(and(eq(warehouses.id, l.warehouse_id!), eq(warehouses.tenantId, request.tenantId)))
          .limit(1);
        if (!warehouse) return fail(reply, ERROR_CODES.NOT_FOUND, `Warehouse not found: ${l.warehouse_id}`);

        const [ingredient] = await request.db
          .select()
          .from(ingredients)
          .where(and(eq(ingredients.id, l.ingredient_id!), eq(ingredients.tenantId, request.tenantId)))
          .limit(1);
        if (!ingredient) return fail(reply, ERROR_CODES.NOT_FOUND, `Ingredient not found: ${l.ingredient_id}`);

        const qty = Number(l.qty);
        const unitCost = Number(l.unit_cost);

        const [movement] = await request.db
          .insert(stockMovements)
          .values({
            tenantId: request.tenantId,
            outletId: warehouse.outletId,
            warehouseId: warehouse.id,
            ingredientId: ingredient.id,
            movementType: 'in_grn',
            qtyChange: String(qty),
            unitId: ingredient.stockUnitId,
            unitCost: String(unitCost),
            totalCost: String(qty * unitCost),
            referenceType: 'goods_receipt',
            referenceId: grn.id,
            performedBy: request.user!.sub
          })
          .returning();

        await request.db
          .insert(ingredientWarehouseBalances)
          .values({
            tenantId: request.tenantId,
            ingredientId: ingredient.id,
            warehouseId: warehouse.id,
            qtyOnHand: String(qty),
            lastMovementAt: new Date()
          })
          .onConflictDoUpdate({
            target: [ingredientWarehouseBalances.ingredientId, ingredientWarehouseBalances.warehouseId],
            set: {
              qtyOnHand: sql`${ingredientWarehouseBalances.qtyOnHand} + ${String(qty)}`,
              lastMovementAt: new Date()
            }
          });

        // Moving-average cost (§8.6). old_qty = total on-hand across all
        // warehouses BEFORE this line (the balance row was just bumped, so
        // subtract this line's qty back out). First-ever receipt → wac = cost.
        const [agg] = await request.db
          .select({ onHand: sql<string>`COALESCE(SUM(${ingredientWarehouseBalances.qtyOnHand}), 0)` })
          .from(ingredientWarehouseBalances)
          .where(
            and(
              eq(ingredientWarehouseBalances.tenantId, request.tenantId),
              eq(ingredientWarehouseBalances.ingredientId, ingredient.id)
            )
          );
        const oldQty = Number(agg?.onHand ?? 0) - qty;
        const oldWac = Number(ingredient.weightedAvgCost ?? unitCost);
        const newWac =
          oldQty + qty <= 0 ? unitCost : (oldQty * oldWac + qty * unitCost) / (oldQty + qty);

        await request.db
          .update(ingredients)
          .set({
            weightedAvgCost: String(newWac),
            latestBuyPrice: String(unitCost),
            updatedAt: new Date()
          })
          .where(eq(ingredients.id, ingredient.id));

        const [grnLine] = await request.db.insert(goodsReceiptLines).values({
          goodsReceiptId: grn.id,
          tenantId: request.tenantId,
          ingredientId: ingredient.id,
          warehouseId: warehouse.id,
          qty: String(qty),
          unitCost: String(unitCost),
          lineTotal: String(qty * unitCost),
          movementId: movement.id,
          purchaseOrderLineId: l.purchase_order_line_id ?? null
        }).returning();

        // ── Batch tracking (§8.4) ────────────────────────────────────────
        // Every GRN line creates one batch. The batch_no is auto and
        // deterministic for traceability. expiry_date is optional — without
        // it, FEFO falls back to receipt-date ordering for this batch.
        const dayKey =
          today.getUTCFullYear() * 10000 + (today.getUTCMonth() + 1) * 100 + today.getUTCDate();
        const batchNo = `BT-${dayKey}-${newId().slice(-6)}`;
        const [batch] = await request.db
          .insert(batches)
          .values({
            tenantId: request.tenantId,
            ingredientId: ingredient.id,
            warehouseId: warehouse.id,
            goodsReceiptLineId: grnLine.id,
            batchNo,
            supplierLotNo: l.supplier_lot_no?.trim() || null,
            manufacturingDate: l.manufacturing_date?.trim() || null,
            expiryDate: l.expiry_date?.trim() || null,
            qtyReceived: String(qty),
            qtyRemaining: String(qty),
            unitCost: String(unitCost)
          })
          .returning();

        // Record the alloc: this stock_movement contributed qty to the batch.
        // POSITIVE qty here (vs the consumption case in FEFO) — receipt = gain.
        await request.db.insert(stockMovementBatchAllocs).values({
          tenantId: request.tenantId,
          stockMovementId: movement.id,
          batchId: batch.id,
          qty: String(qty)
        });
      }

      // ── PO 3-way: bump qty_received + recompute PO header status ────────
      if (resolvedPoId) {
        const perLineReceive = new Map<string, number>();
        for (const l of body.lines) {
          const plId = l.purchase_order_line_id!;
          perLineReceive.set(plId, (perLineReceive.get(plId) ?? 0) + Number(l.qty));
        }
        for (const [plId, addQty] of perLineReceive) {
          await request.db
            .update(purchaseOrderLines)
            .set({ qtyReceived: sql`${purchaseOrderLines.qtyReceived} + ${String(addQty)}` })
            .where(eq(purchaseOrderLines.id, plId));
        }
        // Compute new PO header status: all lines fully received → 'fully_received';
        // any received but not all → 'partially_received'.
        const finalLines = await request.db
          .select()
          .from(purchaseOrderLines)
          .where(eq(purchaseOrderLines.purchaseOrderId, resolvedPoId));
        const allFull = finalLines.every(
          (pl) => Number(pl.qtyReceived) + 1e-6 >= Number(pl.qtyOrdered)
        );
        const newStatus = allFull ? 'fully_received' : 'partially_received';
        await request.db
          .update(purchaseOrders)
          .set({ status: newStatus, updatedAt: new Date() })
          .where(eq(purchaseOrders.id, resolvedPoId));
      }

      await enqueueEvent(request.db, request.tenantId, 'inventory.goods_receipt.created', {
        schema_version: 1,
        goods_receipt_id: grn.id,
        journal_id: journalId,
        total: String(total),
        lines: body.lines.length
      });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.goods_receipt.create',
        resourceType: 'goods_receipt',
        resourceId: grn.id,
        diff: {
          after: { total, subtotal, ppn: ppnAmount, terms, lines: body.lines.length, journal_id: journalId }
        },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      const insertedLines = await request.db
        .select()
        .from(goodsReceiptLines)
        .where(eq(goodsReceiptLines.goodsReceiptId, grn.id));
      return reply.status(201).send({ data: { ...grn, journalId, lines: insertedLines } });
    }
  );

  fastify.get(
    '/goods-receipts',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.tenantId, request.tenantId))
        .orderBy(desc(goodsReceipts.receivedAt))
        .limit(200);
      return { data: list };
    }
  );

  fastify.get(
    '/goods-receipts/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [grn] = await request.db
        .select()
        .from(goodsReceipts)
        .where(and(eq(goodsReceipts.id, id), eq(goodsReceipts.tenantId, request.tenantId)))
        .limit(1);
      if (!grn) return fail(reply, ERROR_CODES.NOT_FOUND, 'Goods receipt not found');
      const lines = await request.db
        .select()
        .from(goodsReceiptLines)
        .where(eq(goodsReceiptLines.goodsReceiptId, id));
      return { data: { ...grn, lines } };
    }
  );
}

