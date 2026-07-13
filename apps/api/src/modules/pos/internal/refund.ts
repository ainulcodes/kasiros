import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { newId } from '@kasiros/ids';
import {
  posTransactions,
  posTransactionItems,
  refunds,
  refundItems,
  recipes,
  recipeIngredients,
  ingredients,
  stockMovements,
  ingredientWarehouseBalances,
  warehouses,
  chartOfAccounts,
  journals,
  journalLines
} from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';

// TECHNICAL_DESIGN §10.3 — refund of a sale.
//
// Sprint 6 MVP:
//   - Refund N items (qty per item) from a paid transaction
//   - Optional return_to_stock per item: reverses the recipe-driven decrement
//     against the materialized BALANCE only. The batch layer (§8.4) is NOT
//     auto-restored on a partial refund — partial-batch reversal needs
//     proportional walk over the original allocs which we haven't built.
//     Void's full-reversal path DOES restore batches correctly.
//   - Reversing journal: Dr Refund Penjualan (4-1400) + Dr PPN Keluaran (2-1100); Cr Cash (1-1000)
//   - Updates transaction.status to 'refunded' (full) or 'partial_refunded'

export async function registerRefundRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/transactions/:id/refund',
    { preHandler: requirePermission('pos.transaction.refund') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        items?: { transaction_item_id: string; qty: string; return_to_stock?: boolean }[];
        reason?: string;
        warehouse_id?: string;
        approved_by?: string;
      };
      if (!body?.items?.length) {
        return fail(reply, ERROR_CODES.VALIDATION, 'items[] required');
      }

      const [tx] = await request.db
        .select()
        .from(posTransactions)
        .where(and(eq(posTransactions.id, id), eq(posTransactions.tenantId, request.tenantId)))
        .limit(1);
      if (!tx) return fail(reply, ERROR_CODES.NOT_FOUND, 'Transaction not found');
      if (tx.status === 'voided') {
        return fail(reply, ERROR_CODES.VALIDATION, 'cannot refund a voided transaction');
      }

      // Pull all original items so we can validate per-item qty caps
      const originalItems = await request.db
        .select()
        .from(posTransactionItems)
        .where(eq(posTransactionItems.transactionId, id));
      const originalById = new Map(originalItems.map((i) => [i.id, i]));

      // Compute total refund amount + validate qty caps
      let refundTotal = 0;
      let taxRefund = 0;
      const refundItemRows: typeof refundItems.$inferInsert[] = [];

      for (const item of body.items) {
        const orig = originalById.get(item.transaction_item_id);
        if (!orig) {
          return fail(reply, ERROR_CODES.VALIDATION, `unknown item ${item.transaction_item_id}`);
        }
        const refundQty = Number(item.qty);
        if (refundQty <= 0 || refundQty > Number(orig.qty)) {
          return fail(reply, ERROR_CODES.VALIDATION,
            `refund qty for ${orig.sku} must be > 0 and <= original ${orig.qty}`);
        }
        const lineRatio = refundQty / Number(orig.qty);
        const lineRefund = Number(orig.lineTotal) * lineRatio;
        const lineTaxRefund = Number(orig.taxAmount) * lineRatio;
        refundTotal += lineRefund;
        taxRefund += lineTaxRefund;

        refundItemRows.push({
          refundId: '',
          tenantId: request.tenantId,
          transactionItemId: orig.id,
          qty: item.qty,
          amount: String(lineRefund),
          returnToStock: item.return_to_stock ?? false
        });
      }

      const subtotalRefund = refundTotal - taxRefund;

      const [refund] = await request.db
        .insert(refunds)
        .values({
          tenantId: request.tenantId,
          transactionId: id,
          outletId: tx.outletId,
          totalAmount: String(refundTotal),
          reason: body.reason,
          performedBy: request.user!.sub,
          approvedBy: body.approved_by,
          returnToStock: body.items.some((i) => i.return_to_stock)
        })
        .returning();
      const refundId = refund.id;

      const insertedRefundItems = await request.db
        .insert(refundItems)
        .values(refundItemRows.map((r) => ({ ...r, refundId })))
        .returning();

      // Reverse stock for items flagged return_to_stock=true.
      if (body.warehouse_id) {
        const [warehouse] = await request.db
          .select()
          .from(warehouses)
          .where(
            and(eq(warehouses.id, body.warehouse_id), eq(warehouses.tenantId, request.tenantId))
          )
          .limit(1);
        if (warehouse) {
          for (const ri of insertedRefundItems) {
            if (!ri.returnToStock) continue;
            const orig = originalById.get(ri.transactionItemId);
            if (!orig) continue;

            const [recipe] = await request.db
              .select()
              .from(recipes)
              .where(
                and(
                  eq(recipes.tenantId, request.tenantId),
                  eq(recipes.productId, orig.productId),
                  eq(recipes.status, 'active')
                )
              )
              .limit(1);
            if (!recipe) continue;

            const recipeRows = await request.db
              .select()
              .from(recipeIngredients)
              .where(eq(recipeIngredients.recipeId, recipe.id));

            for (const ringr of recipeRows) {
              const totalQty = Number(ri.qty) * Number(ringr.qty) * (1 + Number(ringr.wasteFactorPct) / 100);
              const qtyChange = String(totalQty);                  // positive — stock returns to inventory
              const [ing] = await request.db
                .select()
                .from(ingredients)
                .where(eq(ingredients.id, ringr.ingredientId))
                .limit(1);
              if (!ing) continue;

              await request.db.insert(stockMovements).values({
                tenantId: request.tenantId,
                outletId: warehouse.outletId,
                warehouseId: warehouse.id,
                ingredientId: ing.id,
                movementType: 'in_return_customer',
                qtyChange,
                unitId: ing.stockUnitId,
                referenceType: 'refund',
                referenceId: refundId,
                performedBy: request.user!.sub
              });

              await request.db
                .insert(ingredientWarehouseBalances)
                .values({
                  tenantId: request.tenantId,
                  ingredientId: ing.id,
                  warehouseId: warehouse.id,
                  qtyOnHand: qtyChange,
                  lastMovementAt: new Date()
                })
                .onConflictDoUpdate({
                  target: [
                    ingredientWarehouseBalances.ingredientId,
                    ingredientWarehouseBalances.warehouseId
                  ],
                  set: {
                    qtyOnHand: sql`${ingredientWarehouseBalances.qtyOnHand} + ${qtyChange}`,
                    lastMovementAt: new Date()
                  }
                });
            }
          }
        }
      }

      // Reversing journal entry. Dr Refund (4-1400) + Dr PPN Keluaran (2-1100); Cr Cash (1-1000).
      const today = new Date();
      const period = await getOrCreateFiscalPeriod(request.db, request.tenantId, today);
      if (isPeriodClosed(period)) {
        return fail(reply, ERROR_CODES.PERIOD_CLOSED, `fiscal period ${period.year}-${period.month} is closed`);
      }

      const [coaCash] = await request.db
        .select()
        .from(chartOfAccounts)
        .where(
          and(eq(chartOfAccounts.tenantId, request.tenantId), eq(chartOfAccounts.code, '1-1000'))
        )
        .limit(1);
      const [coaRefund] = await request.db
        .select()
        .from(chartOfAccounts)
        .where(
          and(eq(chartOfAccounts.tenantId, request.tenantId), eq(chartOfAccounts.code, '4-1400'))
        )
        .limit(1);
      const [coaPpn] = await request.db
        .select()
        .from(chartOfAccounts)
        .where(
          and(eq(chartOfAccounts.tenantId, request.tenantId), eq(chartOfAccounts.code, '2-1100'))
        )
        .limit(1);

      if (coaCash && coaRefund) {
        const dayKey =
          today.getUTCFullYear() * 10000 +
          (today.getUTCMonth() + 1) * 100 +
          today.getUTCDate();
        const [journal] = await request.db
          .insert(journals)
          .values({
            tenantId: request.tenantId,
            periodId: period.id,
            outletId: tx.outletId,
            journalType: 'reversing',
            sourceType: 'transaction',
            sourceId: refundId,
            referenceNo: `JR-${dayKey}-R${newId().slice(-6)}`,
            date: today.toISOString().slice(0, 10),
            description: `Refund ${tx.receiptNumber}`,
            totalDebit: String(refundTotal),
            totalCredit: String(refundTotal),
            status: 'posted',
            postedAt: new Date(),
            postedBy: request.user!.sub
          })
          .returning();

        const lines: typeof journalLines.$inferInsert[] = [
          {
            journalId: journal.id,
            tenantId: request.tenantId,
            accountId: coaRefund.id,
            outletId: tx.outletId,
            debit: String(subtotalRefund),
            credit: '0',
            description: 'Refund Penjualan'
          },
          {
            journalId: journal.id,
            tenantId: request.tenantId,
            accountId: coaCash.id,
            outletId: tx.outletId,
            debit: '0',
            credit: String(refundTotal),
            description: `Cash refund for ${tx.receiptNumber}`
          }
        ];
        if (taxRefund > 0 && coaPpn) {
          lines.push({
            journalId: journal.id,
            tenantId: request.tenantId,
            accountId: coaPpn.id,
            outletId: tx.outletId,
            debit: String(taxRefund),
            credit: '0',
            description: 'Reverse PPN keluaran'
          });
        }
        await request.db.insert(journalLines).values(lines);
      }

      // Update transaction status
      const totalRefundedQty = body.items.reduce((sum, i) => sum + Number(i.qty), 0);
      const totalOriginalQty = originalItems.reduce((s, i) => s + Number(i.qty), 0);
      const newStatus = totalRefundedQty >= totalOriginalQty ? 'refunded' : 'partial_refunded';
      await request.db
        .update(posTransactions)
        .set({ status: newStatus })
        .where(eq(posTransactions.id, id));

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.transaction.refund',
        resourceType: 'pos_transaction',
        resourceId: id,
        diff: {
          after: {
            refund_id: refundId,
            total_amount: refundTotal,
            new_status: newStatus,
            items: insertedRefundItems.length
          }
        },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({
        data: {
          ...refund,
          new_transaction_status: newStatus,
          items: insertedRefundItems
        }
      });
    }
  );
}

