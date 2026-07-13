import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { purchaseOrders, purchaseOrderLines, suppliers, ingredients } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// Purchase Order state machine (TECHNICAL_DESIGN §10.2):
//
//   draft → submit → approved → (receive) → partially_received → fully_received
//             ↓        ↓
//          cancelled cancelled
//
// fully_received and cancelled are terminal.
//
// We don't post any journal at PO time — POs are commitments, not financial
// events. The journal fires when goods are received (existing GRN flow).

type LineInput = {
  ingredient_id?: string;
  qty_ordered?: string;
  unit_cost?: string;
  notes?: string;
};

const TERMINAL_STATUS = new Set(['fully_received', 'cancelled']);

export async function registerPurchaseOrderRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/purchase-orders',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { supplier_id?: string; status?: string };
      const filters = [eq(purchaseOrders.tenantId, request.tenantId)];
      if (q.supplier_id) filters.push(eq(purchaseOrders.supplierId, q.supplier_id));
      if (q.status) filters.push(eq(purchaseOrders.status, q.status));
      const list = await request.db
        .select()
        .from(purchaseOrders)
        .where(and(...filters))
        .orderBy(desc(purchaseOrders.orderedAt))
        .limit(200);
      return { data: list };
    }
  );

  fastify.get(
    '/purchase-orders/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [po] = await request.db
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, request.tenantId)))
        .limit(1);
      if (!po) return fail(reply, ERROR_CODES.NOT_FOUND, 'Purchase order not found');
      const lines = await request.db
        .select()
        .from(purchaseOrderLines)
        .where(eq(purchaseOrderLines.purchaseOrderId, id));
      return { data: { ...po, lines } };
    }
  );

  fastify.post(
    '/purchase-orders',
    { preHandler: requirePermission('procurement.po.write') },
    async (request, reply) => {
      const body = request.body as {
        supplier_id?: string;
        code?: string;
        expected_at?: string;
        currency?: string;
        ppn_pct?: string;
        notes?: string;
        lines?: LineInput[];
      };
      if (!body?.supplier_id) {
        return fail(reply, ERROR_CODES.VALIDATION, 'supplier_id is required');
      }
      if (!body.lines?.length) {
        return fail(reply, ERROR_CODES.VALIDATION, 'lines[] is required');
      }

      // Validate supplier ownership + active.
      const [supplier] = await request.db
        .select()
        .from(suppliers)
        .where(
          and(
            eq(suppliers.id, body.supplier_id),
            eq(suppliers.tenantId, request.tenantId),
            isNull(suppliers.deletedAt)
          )
        )
        .limit(1);
      if (!supplier) return fail(reply, ERROR_CODES.NOT_FOUND, 'Supplier not found');

      // Validate every line up-front (atomic insert; never partial).
      for (const l of body.lines) {
        if (!l.ingredient_id) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line needs ingredient_id');
        }
        if (!l.qty_ordered || Number(l.qty_ordered) <= 0) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line qty_ordered must be > 0');
        }
        if (l.unit_cost === undefined || Number(l.unit_cost) < 0) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line unit_cost must be >= 0');
        }
        const [ing] = await request.db
          .select({ id: ingredients.id })
          .from(ingredients)
          .where(
            and(eq(ingredients.id, l.ingredient_id), eq(ingredients.tenantId, request.tenantId))
          )
          .limit(1);
        if (!ing) {
          return fail(reply, ERROR_CODES.NOT_FOUND, `Ingredient not found: ${l.ingredient_id}`);
        }
      }

      // Totals.
      let subtotal = 0;
      const lineRows = body.lines.map((l) => {
        const qty = Number(l.qty_ordered);
        const unitCost = Number(l.unit_cost);
        const lineTotal = qty * unitCost;
        subtotal += lineTotal;
        return { qty, unitCost, lineTotal, raw: l };
      });
      const ppnPct = Number(body.ppn_pct ?? '0');
      const ppnAmount = subtotal * (ppnPct / 100);
      const total = subtotal + ppnAmount;

      // Auto-allocate a PO code if the caller didn't pass one. We use a
      // per-tenant sequence based on today + ordinal among today's POs.
      const code = body.code?.trim() || `PO-${Date.now().toString(36).toUpperCase()}`;

      const [po] = await request.db
        .insert(purchaseOrders)
        .values({
          tenantId: request.tenantId,
          supplierId: supplier.id,
          code,
          status: 'draft',
          orderedAt: new Date(),
          expectedAt: body.expected_at ?? null,
          currency: body.currency?.trim() || supplier.defaultCurrency || 'IDR',
          subtotal: String(subtotal),
          ppnPct: String(ppnPct),
          ppnAmount: String(ppnAmount),
          total: String(total),
          notes: body.notes?.trim() || null,
          createdBy: request.user!.sub
        })
        .returning();

      const inserted = await request.db
        .insert(purchaseOrderLines)
        .values(
          lineRows.map((r) => ({
            purchaseOrderId: po.id,
            tenantId: request.tenantId,
            ingredientId: r.raw.ingredient_id!,
            qtyOrdered: String(r.qty),
            unitCost: String(r.unitCost),
            lineTotal: String(r.lineTotal),
            notes: r.raw.notes?.trim() || null
          }))
        )
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'procurement.po.create',
        resourceType: 'purchase_order',
        resourceId: po.id,
        diff: { after: { code, supplier_id: supplier.id, total, lines: inserted.length } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: { ...po, lines: inserted } });
    }
  );

  // Submit a draft (lightweight workflow — just a status change with audit).
  fastify.post(
    '/purchase-orders/:id/submit',
    { preHandler: requirePermission('procurement.po.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [po] = await request.db
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, request.tenantId)))
        .limit(1);
      if (!po) return fail(reply, ERROR_CODES.NOT_FOUND, 'Purchase order not found');
      if (po.status !== 'draft') {
        return fail(reply, ERROR_CODES.VALIDATION, `cannot submit a ${po.status} PO`);
      }
      const [updated] = await request.db
        .update(purchaseOrders)
        .set({ status: 'submitted', updatedAt: new Date() })
        .where(eq(purchaseOrders.id, id))
        .returning();
      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'procurement.po.submit',
        resourceType: 'purchase_order',
        resourceId: id,
        diff: { before: { status: po.status }, after: { status: 'submitted' } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updated };
    }
  );

  fastify.post(
    '/purchase-orders/:id/approve',
    { preHandler: requirePermission('procurement.po.approve') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [po] = await request.db
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, request.tenantId)))
        .limit(1);
      if (!po) return fail(reply, ERROR_CODES.NOT_FOUND, 'Purchase order not found');
      if (po.status !== 'draft' && po.status !== 'submitted') {
        return fail(reply, ERROR_CODES.VALIDATION, `cannot approve a ${po.status} PO`);
      }
      const [updated] = await request.db
        .update(purchaseOrders)
        .set({
          status: 'approved',
          approvedBy: request.user!.sub,
          approvedAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(purchaseOrders.id, id))
        .returning();
      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'procurement.po.approve',
        resourceType: 'purchase_order',
        resourceId: id,
        diff: { before: { status: po.status }, after: { status: 'approved' } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updated };
    }
  );

  fastify.post(
    '/purchase-orders/:id/cancel',
    { preHandler: requirePermission('procurement.po.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { reason?: string };
      const [po] = await request.db
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, request.tenantId)))
        .limit(1);
      if (!po) return fail(reply, ERROR_CODES.NOT_FOUND, 'Purchase order not found');
      if (TERMINAL_STATUS.has(po.status)) {
        return fail(reply, ERROR_CODES.VALIDATION, `cannot cancel a ${po.status} PO`);
      }
      if (po.status === 'partially_received') {
        return fail(
          reply,
          ERROR_CODES.VALIDATION,
          'cannot cancel a partially-received PO; create a credit note workflow instead'
        );
      }
      const [updated] = await request.db
        .update(purchaseOrders)
        .set({
          status: 'cancelled',
          cancelledBy: request.user!.sub,
          cancelledAt: new Date(),
          cancelReason: body.reason?.trim() || null,
          updatedAt: new Date()
        })
        .where(eq(purchaseOrders.id, id))
        .returning();
      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'procurement.po.cancel',
        resourceType: 'purchase_order',
        resourceId: id,
        diff: { before: { status: po.status }, after: { status: 'cancelled', reason: body.reason ?? null } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updated };
    }
  );
}
