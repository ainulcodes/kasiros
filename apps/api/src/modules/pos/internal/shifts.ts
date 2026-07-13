import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, sql } from 'drizzle-orm';
import { shifts, outlets, posTransactions, cashDrawerMovements } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// /v1/pos/shifts:open and /shifts/:id/{close,cash-movements,z-report}.
// Only one open shift per (outlet, user). Cash reconciliation:
//
//   expected_drawer = opening_float
//                    + cash_payments_received
//                    - change_returned
//                    + pay_in - pay_out - drop
//
// Voided transactions are excluded — a void asserts the sale never happened,
// so its cash never entered the drawer.

type ShiftCash = {
  openingFloat: number;
  cashReceived: number;
  changeReturned: number;
  payIn: number;
  payOut: number;
  drop: number;
  expectedCash: number;
  grossSales: number;
  txCount: number;
  byMethod: Record<string, number>;
};

async function computeShiftCash(
  db: NodePgDatabase,
  tenantId: string,
  shift: typeof shifts.$inferSelect
): Promise<ShiftCash> {
  // Cash received + change returned, restricted to non-voided txns in this shift.
  const cashRow = await db.execute<{ cash_received: string; change_returned: string }>(sql`
    SELECT
      COALESCE(SUM(p.amount), 0)        AS cash_received,
      COALESCE(SUM(t.change_due), 0)    AS change_returned
    FROM payment p
    JOIN pos_transaction t ON t.id = p.transaction_id
    WHERE t.tenant_id = ${tenantId}
      AND t.shift_id  = ${shift.id}
      AND t.status <> 'voided'
      AND p.method = 'cash'
  `);

  // Gross sales + tx count (non-voided) and a per-method payment breakdown.
  const salesRow = await db.execute<{ gross: string; n: string }>(sql`
    SELECT COALESCE(SUM(grand_total), 0) AS gross, COUNT(*) AS n
    FROM pos_transaction
    WHERE tenant_id = ${tenantId} AND shift_id = ${shift.id} AND status <> 'voided'
  `);

  const methodRows = await db.execute<{ method: string; total: string }>(sql`
    SELECT p.method, COALESCE(SUM(p.amount), 0) AS total
    FROM payment p
    JOIN pos_transaction t ON t.id = p.transaction_id
    WHERE t.tenant_id = ${tenantId} AND t.shift_id = ${shift.id} AND t.status <> 'voided'
    GROUP BY p.method
  `);

  const drawerRow = await db.execute<{ type: string; total: string }>(sql`
    SELECT type, COALESCE(SUM(amount), 0) AS total
    FROM cash_drawer_movement
    WHERE tenant_id = ${tenantId} AND shift_id = ${shift.id}
    GROUP BY type
  `);

  const cashReceived = Number(cashRow.rows?.[0]?.cash_received ?? 0);
  const changeReturned = Number(cashRow.rows?.[0]?.change_returned ?? 0);
  const drawerByType = new Map<string, number>();
  for (const r of drawerRow.rows ?? []) drawerByType.set(r.type, Number(r.total));
  const payIn = drawerByType.get('pay_in') ?? 0;
  const payOut = drawerByType.get('pay_out') ?? 0;
  const drop = drawerByType.get('drop') ?? 0;
  const openingFloat = Number(shift.openingFloat);

  const byMethod: Record<string, number> = {};
  for (const r of methodRows.rows ?? []) byMethod[r.method] = Number(r.total);

  return {
    openingFloat,
    cashReceived,
    changeReturned,
    payIn,
    payOut,
    drop,
    expectedCash: openingFloat + cashReceived - changeReturned + payIn - payOut - drop,
    grossSales: Number(salesRow.rows?.[0]?.gross ?? 0),
    txCount: Number(salesRow.rows?.[0]?.n ?? 0),
    byMethod
  };
}

export async function registerShiftRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/shifts',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request) => {
      const q = request.query as { outlet_id?: string; status?: string };
      const filters = [eq(shifts.tenantId, request.tenantId)];
      if (q.outlet_id) filters.push(eq(shifts.outletId, q.outlet_id));
      if (q.status) filters.push(eq(shifts.status, q.status));
      const list = await request.db.select().from(shifts).where(and(...filters));
      return { data: list };
    }
  );

  fastify.post(
    '/shifts:open',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const body = request.body as { outlet_id?: string; opening_float?: string };
      if (!body?.outlet_id) {
        return fail(reply, ERROR_CODES.VALIDATION, 'outlet_id is required');
      }
      // Validate outlet belongs to this tenant
      const [outlet] = await request.db
        .select({ id: outlets.id })
        .from(outlets)
        .where(and(eq(outlets.id, body.outlet_id), eq(outlets.tenantId, request.tenantId)))
        .limit(1);
      if (!outlet) return fail(reply, ERROR_CODES.NOT_FOUND, 'Outlet not found');

      // Reject if user already has an open shift at this outlet.
      const existing = await request.db
        .select({ id: shifts.id })
        .from(shifts)
        .where(
          and(
            eq(shifts.tenantId, request.tenantId),
            eq(shifts.outletId, body.outlet_id),
            eq(shifts.userId, request.user!.sub),
            eq(shifts.status, 'open')
          )
        )
        .limit(1);
      if (existing.length > 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'an open shift already exists for this user/outlet');
      }

      const [created] = await request.db
        .insert(shifts)
        .values({
          tenantId: request.tenantId,
          outletId: body.outlet_id,
          userId: request.user!.sub,
          openingFloat: body.opening_float ?? '0'
        })
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.shift.open',
        resourceType: 'shift',
        resourceId: created.id,
        diff: { after: { outlet_id: body.outlet_id, opening_float: created.openingFloat } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return reply.status(201).send({ data: created });
    }
  );

  // §6.5 #3 — paid-in / paid-out / drop against an open shift.
  fastify.post(
    '/shifts/:id/cash-movements',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { type?: string; amount?: string; reason?: string };
      const TYPES = ['pay_in', 'pay_out', 'drop'];
      if (!body?.type || !TYPES.includes(body.type)) {
        return fail(reply, ERROR_CODES.VALIDATION, `type must be one of ${TYPES.join(', ')}`);
      }
      if (!body.amount || Number(body.amount) <= 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'amount must be > 0');
      }

      const [shift] = await request.db
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, id), eq(shifts.tenantId, request.tenantId)))
        .limit(1);
      if (!shift) return fail(reply, ERROR_CODES.NOT_FOUND, 'Shift not found');
      if (shift.status !== 'open') {
        return fail(reply, ERROR_CODES.VALIDATION, 'shift is not open');
      }

      const [movement] = await request.db
        .insert(cashDrawerMovements)
        .values({
          tenantId: request.tenantId,
          shiftId: shift.id,
          outletId: shift.outletId,
          type: body.type,
          amount: body.amount,
          reason: body.reason,
          performedBy: request.user!.sub
        })
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.shift.cash',
        resourceType: 'shift',
        resourceId: shift.id,
        diff: { after: { type: body.type, amount: body.amount, reason: body.reason ?? null } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return reply.status(201).send({ data: movement });
    }
  );

  // §6.5 #6 — Z-report. Works on an open shift (live preview) or closed
  // (final). Reconciles the physical drawer against expected cash.
  fastify.get(
    '/shifts/:id/z-report',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [shift] = await request.db
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, id), eq(shifts.tenantId, request.tenantId)))
        .limit(1);
      if (!shift) return fail(reply, ERROR_CODES.NOT_FOUND, 'Shift not found');

      const cash = await computeShiftCash(request.db, request.tenantId, shift);
      return {
        data: {
          shiftId: shift.id,
          outletId: shift.outletId,
          status: shift.status,
          openedAt: shift.openedAt,
          closedAt: shift.closedAt,
          openingFloat: String(cash.openingFloat),
          cashReceived: String(cash.cashReceived),
          changeReturned: String(cash.changeReturned),
          payIn: String(cash.payIn),
          payOut: String(cash.payOut),
          drop: String(cash.drop),
          expectedCash: String(cash.expectedCash),
          cashCounted: shift.cashCounted,
          variance: shift.variance,
          grossSales: String(cash.grossSales),
          transactionCount: cash.txCount,
          paymentsByMethod: cash.byMethod
        }
      };
    }
  );

  fastify.post(
    '/shifts/:id/close',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { cash_counted?: string; variance_reason?: string };

      const [shift] = await request.db
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, id), eq(shifts.tenantId, request.tenantId)))
        .limit(1);
      if (!shift) return fail(reply, ERROR_CODES.NOT_FOUND, 'Shift not found');
      if (shift.status !== 'open') return fail(reply, ERROR_CODES.VALIDATION, 'shift not open');

      // §6.4.3 — a shift cannot close while it has open transactions.
      const [openTx] = await request.db
        .select({ id: posTransactions.id })
        .from(posTransactions)
        .where(
          and(
            eq(posTransactions.tenantId, request.tenantId),
            eq(posTransactions.shiftId, shift.id),
            eq(posTransactions.status, 'open')
          )
        )
        .limit(1);
      if (openTx) {
        return fail(reply, ERROR_CODES.VALIDATION, 'shift has open transactions; close them first');
      }

      const cash = await computeShiftCash(request.db, request.tenantId, shift);
      const expected = String(cash.expectedCash);
      const counted = body.cash_counted ?? expected;
      const variance = String(Number(counted) - Number(expected));

      const [updated] = await request.db
        .update(shifts)
        .set({
          status: 'closed',
          closedAt: new Date(),
          cashCounted: counted,
          cashExpected: expected,
          variance,
          varianceReason: body.variance_reason,
          closedReport: {
            openingFloat: String(cash.openingFloat),
            cashReceived: String(cash.cashReceived),
            changeReturned: String(cash.changeReturned),
            payIn: String(cash.payIn),
            payOut: String(cash.payOut),
            drop: String(cash.drop),
            expectedCash: expected,
            grossSales: String(cash.grossSales),
            transactionCount: cash.txCount,
            paymentsByMethod: cash.byMethod
          }
        })
        .where(eq(shifts.id, id))
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'pos.shift.close',
        resourceType: 'shift',
        resourceId: id,
        diff: { after: { variance, counted, expected } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updated };
    }
  );
}
