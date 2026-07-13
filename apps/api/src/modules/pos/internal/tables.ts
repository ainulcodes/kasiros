import type { FastifyInstance } from 'fastify';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  restaurantTables,
  orderSessions,
  posTransactions
} from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// TECHNICAL_DESIGN §6.4.4 — table state machine + order_session lifecycle.
//
// State transitions (enforced here, not in DB):
//
//   available → seat       → occupied  (creates order_session, sets current_session_id)
//   occupied  → release    → dirty     (closes session; refuses if any open tx)
//   dirty     → clean      → available
//   *         → block      → blocked   (admin)
//   blocked   → unblock    → available
//
// Sessions live independently for takeaway/delivery (table_id = NULL).

const ALLOWED_TABLE_STATUSES = new Set([
  'available', 'occupied', 'reserved', 'dirty', 'blocked'
]);

export async function registerTableRoutes(fastify: FastifyInstance) {
  // ── Tables: list ─────────────────────────────────────────────────────
  fastify.get(
    '/tables',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request) => {
      const q = request.query as { outlet_id?: string; status?: string };
      const filters = [
        eq(restaurantTables.tenantId, request.tenantId),
        isNull(restaurantTables.deletedAt)
      ];
      if (q.outlet_id) filters.push(eq(restaurantTables.outletId, q.outlet_id));
      if (q.status && ALLOWED_TABLE_STATUSES.has(q.status)) {
        filters.push(eq(restaurantTables.status, q.status));
      }
      const list = await request.db
        .select()
        .from(restaurantTables)
        .where(and(...filters))
        .orderBy(restaurantTables.code);
      return { data: list };
    }
  );

  fastify.get(
    '/tables/:id',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [row] = await request.db
        .select()
        .from(restaurantTables)
        .where(
          and(
            eq(restaurantTables.id, id),
            eq(restaurantTables.tenantId, request.tenantId),
            isNull(restaurantTables.deletedAt)
          )
        )
        .limit(1);
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'Table not found');
      return { data: row };
    }
  );

  // ── Tables: create ───────────────────────────────────────────────────
  fastify.post(
    '/tables',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const body = request.body as {
        outlet_id?: string; code?: string; label?: string; capacity?: number;
      };
      if (!body?.outlet_id || !body.code?.trim()) {
        return fail(reply, ERROR_CODES.VALIDATION, 'outlet_id and code are required');
      }
      const capacity = Number(body.capacity ?? 2);
      if (capacity < 1) return fail(reply, ERROR_CODES.VALIDATION, 'capacity must be >= 1');

      const [created] = await request.db
        .insert(restaurantTables)
        .values({
          tenantId: request.tenantId,
          outletId: body.outlet_id,
          code: body.code.trim(),
          label: body.label?.trim() || null,
          capacity
        })
        .returning();
      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.table.create',
        resourceType: 'restaurant_table',
        resourceId: created.id,
        diff: { after: { code: created.code, capacity } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return reply.status(201).send({ data: created });
    }
  );

  // ── Tables: PATCH label / capacity (not status — only state machine moves) ─
  fastify.patch(
    '/tables/:id',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { label?: string; capacity?: number; notes?: string };
      const [existing] = await request.db
        .select()
        .from(restaurantTables)
        .where(
          and(
            eq(restaurantTables.id, id),
            eq(restaurantTables.tenantId, request.tenantId),
            isNull(restaurantTables.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Table not found');

      const [updated] = await request.db
        .update(restaurantTables)
        .set({
          label: body.label !== undefined ? (body.label.trim() || null) : existing.label,
          capacity: body.capacity ?? existing.capacity,
          notes: body.notes !== undefined ? (body.notes.trim() || null) : existing.notes,
          updatedAt: new Date()
        })
        .where(eq(restaurantTables.id, id))
        .returning();
      return { data: updated };
    }
  );

  // ── Tables: SEAT — available → occupied, creates session ─────────────
  fastify.post(
    '/tables/:id/seat',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { pax?: number; notes?: string };

      const [table] = await request.db
        .select()
        .from(restaurantTables)
        .where(
          and(
            eq(restaurantTables.id, id),
            eq(restaurantTables.tenantId, request.tenantId),
            isNull(restaurantTables.deletedAt)
          )
        )
        .limit(1);
      if (!table) return fail(reply, ERROR_CODES.NOT_FOUND, 'Table not found');
      if (table.status !== 'available') {
        return fail(reply, ERROR_CODES.VALIDATION,
          `cannot seat a ${table.status} table`, { current_status: table.status });
      }

      const [session] = await request.db
        .insert(orderSessions)
        .values({
          tenantId: request.tenantId,
          outletId: table.outletId,
          tableId: table.id,
          status: 'open',
          pax: Number(body.pax ?? 1),
          openedBy: request.user!.sub,
          notes: body.notes?.trim() || null
        })
        .returning();

      const [updatedTable] = await request.db
        .update(restaurantTables)
        .set({ status: 'occupied', currentSessionId: session.id, updatedAt: new Date() })
        .where(eq(restaurantTables.id, table.id))
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.table.seat',
        resourceType: 'restaurant_table',
        resourceId: table.id,
        diff: { after: { session_id: session.id, pax: session.pax } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: { table: updatedTable, session } });
    }
  );

  // ── Tables: RELEASE — occupied → dirty (auto-close session) ──────────
  // Refuses if any transaction on the session is still 'open' (kiosk-model
  // txns are always paid+closed, but the design leaves room for held tabs).
  fastify.post(
    '/tables/:id/release',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const [table] = await request.db
        .select()
        .from(restaurantTables)
        .where(
          and(
            eq(restaurantTables.id, id),
            eq(restaurantTables.tenantId, request.tenantId),
            isNull(restaurantTables.deletedAt)
          )
        )
        .limit(1);
      if (!table) return fail(reply, ERROR_CODES.NOT_FOUND, 'Table not found');
      if (table.status !== 'occupied') {
        return fail(reply, ERROR_CODES.VALIDATION,
          `cannot release a ${table.status} table`, { current_status: table.status });
      }
      if (!table.currentSessionId) {
        // Defensive: occupied without a session id is an invariant break.
        return fail(reply, ERROR_CODES.VALIDATION, 'occupied table has no current session');
      }

      // Any open transactions on this session block the release.
      const openTx = await request.db
        .select({ id: posTransactions.id })
        .from(posTransactions)
        .where(
          and(
            eq(posTransactions.tenantId, request.tenantId),
            eq(posTransactions.sessionId, table.currentSessionId),
            eq(posTransactions.status, 'open')
          )
        )
        .limit(1);
      if (openTx.length > 0) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'session has open transactions; close or void them first');
      }

      await request.db
        .update(orderSessions)
        .set({
          status: 'closed',
          closedBy: request.user!.sub,
          closedAt: new Date()
        })
        .where(eq(orderSessions.id, table.currentSessionId));

      const [updatedTable] = await request.db
        .update(restaurantTables)
        .set({ status: 'dirty', currentSessionId: null, updatedAt: new Date() })
        .where(eq(restaurantTables.id, table.id))
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.table.release',
        resourceType: 'restaurant_table',
        resourceId: table.id,
        diff: { before: { status: 'occupied' }, after: { status: 'dirty', closed_session: table.currentSessionId } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updatedTable };
    }
  );

  // ── Tables: CLEAN — dirty → available ────────────────────────────────
  fastify.post(
    '/tables/:id/clean',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [table] = await request.db
        .select()
        .from(restaurantTables)
        .where(
          and(
            eq(restaurantTables.id, id),
            eq(restaurantTables.tenantId, request.tenantId),
            isNull(restaurantTables.deletedAt)
          )
        )
        .limit(1);
      if (!table) return fail(reply, ERROR_CODES.NOT_FOUND, 'Table not found');
      if (table.status !== 'dirty') {
        return fail(reply, ERROR_CODES.VALIDATION,
          `cannot clean a ${table.status} table`, { current_status: table.status });
      }
      const [updated] = await request.db
        .update(restaurantTables)
        .set({ status: 'available', updatedAt: new Date() })
        .where(eq(restaurantTables.id, table.id))
        .returning();
      return { data: updated };
    }
  );

  // ── Sessions ─────────────────────────────────────────────────────────
  fastify.get(
    '/sessions/:id',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [session] = await request.db
        .select()
        .from(orderSessions)
        .where(
          and(
            eq(orderSessions.id, id),
            eq(orderSessions.tenantId, request.tenantId)
          )
        )
        .limit(1);
      if (!session) return fail(reply, ERROR_CODES.NOT_FOUND, 'Session not found');

      // Attach the linked transactions for the bill view.
      const txns = await request.db
        .select({
          id: posTransactions.id,
          receiptNumber: posTransactions.receiptNumber,
          status: posTransactions.status,
          grandTotal: posTransactions.grandTotal,
          paidTotal: posTransactions.paidTotal,
          changeDue: posTransactions.changeDue,
          paidAt: posTransactions.paidAt
        })
        .from(posTransactions)
        .where(
          and(
            eq(posTransactions.tenantId, request.tenantId),
            eq(posTransactions.sessionId, id)
          )
        );

      const sessionTotalRow = await request.db.execute<{ total: string }>(sql`
        SELECT COALESCE(SUM(grand_total), 0)::text AS total
        FROM pos_transaction
        WHERE tenant_id = ${request.tenantId}
          AND session_id = ${id}
          AND status <> 'voided'
      `);
      const sessionTotal = (sessionTotalRow as { rows: { total: string }[] }).rows?.[0]?.total ?? '0';

      return { data: { ...session, transactions: txns, sessionTotal } };
    }
  );

  // Direct session close (for sessions without a table — takeaway/delivery,
  // not exercised here yet but the endpoint is consistent with table release).
  fastify.post(
    '/sessions/:id/close',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [session] = await request.db
        .select()
        .from(orderSessions)
        .where(
          and(
            eq(orderSessions.id, id),
            eq(orderSessions.tenantId, request.tenantId)
          )
        )
        .limit(1);
      if (!session) return fail(reply, ERROR_CODES.NOT_FOUND, 'Session not found');
      if (session.status !== 'open') {
        return fail(reply, ERROR_CODES.VALIDATION, `session is ${session.status}`);
      }

      const openTx = await request.db
        .select({ id: posTransactions.id })
        .from(posTransactions)
        .where(
          and(
            eq(posTransactions.tenantId, request.tenantId),
            eq(posTransactions.sessionId, id),
            eq(posTransactions.status, 'open')
          )
        )
        .limit(1);
      if (openTx.length > 0) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'session has open transactions; close or void them first');
      }

      const [updated] = await request.db
        .update(orderSessions)
        .set({ status: 'closed', closedBy: request.user!.sub, closedAt: new Date() })
        .where(eq(orderSessions.id, id))
        .returning();

      // If this session was holding a table, free it (defense in depth — release
      // would normally take this path, but a direct close needs the cleanup too).
      if (session.tableId) {
        await request.db
          .update(restaurantTables)
          .set({ status: 'dirty', currentSessionId: null, updatedAt: new Date() })
          .where(
            and(
              eq(restaurantTables.id, session.tableId),
              eq(restaurantTables.currentSessionId, id)
            )
          );
      }

      return { data: updated };
    }
  );
}
