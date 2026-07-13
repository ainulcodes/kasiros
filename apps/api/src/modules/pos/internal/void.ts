import type { FastifyInstance } from 'fastify';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  posTransactions,
  stockMovements,
  ingredientWarehouseBalances,
  journals,
  journalLines,
  kdsTickets
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { enqueueEvent } from '../../../lib/events.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';
import { reverseAllocsFor } from '../../../lib/fefo.js';

// TECHNICAL_DESIGN §6.4.1 — void a transaction.
//
// VOIDED is terminal. A void must atomically undo *everything* the commit did:
//   - reverse the auto-journal (post a mirror entry; mark the original reversed)
//   - reverse stock (opposing stock_movement + balance adjustment)
//   - cancel KDS tickets not already served
//   - flip status → 'voided' with voided_{at,by,reason}
//
// Distinct from refund: a void asserts the sale *never happened* (cashier
// mistake, abandoned order). A sale that produced revenue and the customer
// later returns goods is a refund, not a void. Per §6.4.1 a closed/refunded
// transaction can no longer be voided — it must go through refund.

export async function registerVoidRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/transactions/:id/void',
    { preHandler: requirePermission('pos.transaction.void') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { reason?: string; approved_by?: string };

      const [tx] = await request.db
        .select()
        .from(posTransactions)
        .where(and(eq(posTransactions.id, id), eq(posTransactions.tenantId, request.tenantId)))
        .limit(1);
      if (!tx) return fail(reply, ERROR_CODES.NOT_FOUND, 'Transaction not found');
      if (tx.status === 'voided') {
        return fail(reply, ERROR_CODES.VALIDATION, 'transaction is already voided');
      }
      if (tx.status === 'refunded' || tx.status === 'partial_refunded') {
        return fail(
          reply,
          ERROR_CODES.VALIDATION,
          'a refunded transaction cannot be voided — use refund for the remainder'
        );
      }
      if (tx.status === 'closed') {
        return fail(
          reply,
          ERROR_CODES.VALIDATION,
          'a closed transaction cannot be voided — issue a refund instead'
        );
      }

      // ── 1. Reverse the auto-journal ────────────────────────────────────
      // There is at most one posted 'sale' journal for this tx (commit pipeline
      // posts exactly one). Mirror every line; mark the original reversed.
      let reversedJournalId: string | null = null;
      const [saleJournal] = await request.db
        .select()
        .from(journals)
        .where(
          and(
            eq(journals.tenantId, request.tenantId),
            eq(journals.sourceType, 'transaction'),
            eq(journals.sourceId, tx.id),
            eq(journals.journalType, 'sale')
          )
        )
        .limit(1);

      if (saleJournal && !saleJournal.reversedByJournalId) {
        const origLines = await request.db
          .select()
          .from(journalLines)
          .where(eq(journalLines.journalId, saleJournal.id));

        const today = new Date();
        const period = await getOrCreateFiscalPeriod(request.db, request.tenantId, today);
        if (isPeriodClosed(period)) {
          return fail(reply, ERROR_CODES.PERIOD_CLOSED, `fiscal period ${period.year}-${period.month} is closed`);
        }
        const dayKey =
          today.getUTCFullYear() * 10000 +
          (today.getUTCMonth() + 1) * 100 +
          today.getUTCDate();

        const [reversal] = await request.db
          .insert(journals)
          .values({
            tenantId: request.tenantId,
            periodId: period.id,
            outletId: tx.outletId,
            journalType: 'reversing',
            sourceType: 'transaction',
            sourceId: tx.id,
            referenceNo: `JV-${dayKey}-${newId().slice(-6)}`,
            date: today.toISOString().slice(0, 10),
            description: `Void ${tx.receiptNumber}`,
            totalDebit: saleJournal.totalCredit,
            totalCredit: saleJournal.totalDebit,
            status: 'posted',
            postedAt: new Date(),
            postedBy: request.user!.sub
          })
          .returning();
        reversedJournalId = reversal.id;

        if (origLines.length > 0) {
          await request.db.insert(journalLines).values(
            origLines.map((l) => ({
              journalId: reversal.id,
              tenantId: request.tenantId,
              accountId: l.accountId,
              outletId: l.outletId,
              debit: l.credit, // mirror
              credit: l.debit,
              description: `Reversal: ${l.description ?? ''}`.trim(),
              customerId: l.customerId,
              productId: l.productId,
              ingredientId: l.ingredientId,
              costCenter: l.costCenter
            }))
          );
        }

        await request.db
          .update(journals)
          .set({ reversedByJournalId: reversal.id })
          .where(eq(journals.id, saleJournal.id));
      }

      // ── 2. Reverse stock ───────────────────────────────────────────────
      // Re-use the movements the commit actually wrote (referenceType=
      // 'transaction', referenceId=tx.id) so we reverse exactly what was
      // consumed — no recipe re-explosion, immune to recipe edits since sale.
      const consumed = await request.db
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.tenantId, request.tenantId),
            eq(stockMovements.referenceType, 'transaction'),
            eq(stockMovements.referenceId, tx.id)
          )
        );

      for (const m of consumed) {
        const reverseQty = String(-Number(m.qtyChange)); // out_sale was negative → positive return
        const [reverseMov] = await request.db.insert(stockMovements).values({
          tenantId: request.tenantId,
          outletId: m.outletId,
          warehouseId: m.warehouseId,
          ingredientId: m.ingredientId,
          movementType: 'in_void',
          qtyChange: reverseQty,
          unitId: m.unitId,
          referenceType: 'transaction_void',
          referenceId: tx.id,
          performedBy: request.user!.sub
        }).returning();

        // Reverse batch allocations: bump batch.qty_remaining back to what
        // FEFO took during the original sale. If no allocs exist (ingredient
        // never had batches), this is a no-op and the balance path below still
        // restores the qty.
        await reverseAllocsFor(request.db, request.tenantId, m.id, reverseMov.id);

        await request.db
          .update(ingredientWarehouseBalances)
          .set({
            qtyOnHand: sql`${ingredientWarehouseBalances.qtyOnHand} + ${reverseQty}`,
            lastMovementAt: new Date()
          })
          .where(
            and(
              eq(ingredientWarehouseBalances.tenantId, request.tenantId),
              eq(ingredientWarehouseBalances.ingredientId, m.ingredientId),
              eq(ingredientWarehouseBalances.warehouseId, m.warehouseId)
            )
          );
      }

      // ── 3. Cancel KDS tickets not already served ───────────────────────
      await request.db
        .update(kdsTickets)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(
          and(
            eq(kdsTickets.tenantId, request.tenantId),
            eq(kdsTickets.transactionId, tx.id),
            inArray(kdsTickets.status, ['fired', 'in_progress', 'ready'])
          )
        );

      // ── 4. Flip transaction status (terminal) ──────────────────────────
      const [updated] = await request.db
        .update(posTransactions)
        .set({
          status: 'voided',
          voidedAt: new Date(),
          voidedBy: request.user!.sub,
          voidReason: body.reason ?? null
        })
        .where(eq(posTransactions.id, tx.id))
        .returning();

      await enqueueEvent(request.db, request.tenantId, 'pos.transaction.voided', {
        schema_version: 1,
        transaction_id: tx.id,
        outlet_id: tx.outletId,
        reversed_journal_id: reversedJournalId,
        reason: body.reason ?? null
      });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.transaction.void',
        resourceType: 'pos_transaction',
        resourceId: tx.id,
        diff: {
          before: { status: tx.status },
          after: {
            status: 'voided',
            reversed_journal_id: reversedJournalId,
            reversed_movements: consumed.length,
            reason: body.reason ?? null,
            approved_by: body.approved_by ?? null
          }
        },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: updated };
    }
  );
}

