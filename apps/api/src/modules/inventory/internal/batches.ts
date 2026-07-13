import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';
import { batches } from '@kasiros/db';
import { requirePermission } from '../../../plugins/permissions.js';

// Batch read endpoints — list with filters + expiring-soon shortcut.
//
// Batches are write-only by the GRN code path; expose only reads here.

export async function registerBatchRoutes(fastify: FastifyInstance) {
  // GET /v1/inventory/batches?ingredient_id=&warehouse_id=&status=&active_only=true
  fastify.get(
    '/batches',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as {
        ingredient_id?: string;
        warehouse_id?: string;
        status?: string;
        active_only?: string;
      };
      const filters = [eq(batches.tenantId, request.tenantId)];
      if (q.ingredient_id) filters.push(eq(batches.ingredientId, q.ingredient_id));
      if (q.warehouse_id) filters.push(eq(batches.warehouseId, q.warehouse_id));
      if (q.status) filters.push(eq(batches.status, q.status));
      if (q.active_only === 'true') {
        filters.push(eq(batches.status, 'active'));
        filters.push(gt(batches.qtyRemaining, '0'));
      }
      const list = await request.db
        .select()
        .from(batches)
        .where(and(...filters))
        .orderBy(asc(batches.expiryDate), asc(batches.receivedAt))
        .limit(500);
      return { data: list };
    }
  );

  // GET /v1/inventory/batches/expiring?days=30
  // Returns active batches with qty > 0 whose expiry_date is in the next N
  // days (default 30). Drives the UI's "near expiry" alert.
  fastify.get(
    '/batches/expiring',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { days?: string };
      const days = Math.max(0, Math.min(365, Number(q.days ?? '30')));
      const cutoff = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      const list = await request.db
        .select()
        .from(batches)
        .where(
          and(
            eq(batches.tenantId, request.tenantId),
            eq(batches.status, 'active'),
            gt(batches.qtyRemaining, '0'),
            sql`${batches.expiryDate} IS NOT NULL`,
            lte(batches.expiryDate, cutoff)
          )
        )
        .orderBy(asc(batches.expiryDate));
      return { data: { cutoff, days, batches: list } };
    }
  );
}
