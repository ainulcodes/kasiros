import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  posTransactions,
  posTransactionItems,
  payments,
  refunds,
  refundItems
} from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';

// Read-only views over committed POS transactions. Used by the web UI to render
// the transactions list and a tx detail with refund history.

export async function registerTransactionReadRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/transactions',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request) => {
      const q = request.query as {
        outlet_id?: string;
        status?: string;
        limit?: string;
      };
      const filters = [eq(posTransactions.tenantId, request.tenantId)];
      if (q.outlet_id) filters.push(eq(posTransactions.outletId, q.outlet_id));
      if (q.status) filters.push(eq(posTransactions.status, q.status));
      const limit = Math.min(Number(q.limit ?? '100'), 500);

      const list = await request.db
        .select()
        .from(posTransactions)
        .where(and(...filters))
        .orderBy(desc(posTransactions.createdAt))
        .limit(limit);
      return { data: list };
    }
  );

  fastify.get(
    '/transactions/:id',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [tx] = await request.db
        .select()
        .from(posTransactions)
        .where(and(eq(posTransactions.id, id), eq(posTransactions.tenantId, request.tenantId)))
        .limit(1);
      if (!tx) return fail(reply, ERROR_CODES.NOT_FOUND, 'Transaction not found');

      const [items, paymentRows, refundRows] = await Promise.all([
        request.db
          .select()
          .from(posTransactionItems)
          .where(eq(posTransactionItems.transactionId, id)),
        request.db
          .select()
          .from(payments)
          .where(eq(payments.transactionId, id)),
        request.db
          .select()
          .from(refunds)
          .where(eq(refunds.transactionId, id))
          .orderBy(desc(refunds.createdAt))
      ]);

      // Hydrate refund items
      const refundIds = refundRows.map((r) => r.id);
      const refundItemRows = refundIds.length
        ? await request.db
            .select()
            .from(refundItems)
            .where(inArray(refundItems.refundId, refundIds))
        : [];
      const refundData = refundRows.map((r) => ({
        ...r,
        items: refundItemRows.filter((ri) => ri.refundId === r.id)
      }));

      return {
        data: {
          ...tx,
          items,
          payments: paymentRows,
          refunds: refundData
        }
      };
    }
  );
}
