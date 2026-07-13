import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import {
  outlets,
  shifts,
  syncOpLogs,
  cashDrawerMovements,
  restaurantTables,
  customers,
  products,
  ingredients,
  ingredientWarehouseBalances,
  warehouses
} from '@kasiros/db';
import { commitTransaction, type CommitInput } from './commit.js';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// TECHNICAL_DESIGN §6.8 — Offline-first sync.
//
// Two endpoints:
//   * POST /v1/pos/sync/operations — batch envelope of ops from an offline
//     device. Each op carries a `client_op_id` (ULID); we replay cached
//     responses for the SAME client_op_id (idempotency log persisted in
//     sync_op_log). Per-op result is returned in the same order as input.
//
//   * GET  /v1/pos/sync/snapshot?outlet_id=... — bootstrap snapshot for a
//     fresh device. Returns the master data needed for offline POS.
//
// Op types supported (financial-safety bar):
//   - `transaction.create`     (full POS commit pipeline)
//   - `shift.open`             (open a shift offline)
//   - `cash_drawer.movement`   (paid-in / paid-out / drop)
//
// Deferred (per §6.5):
//   - transaction.void / transaction.refund — operator does these online.
//   - Snapshot deltas (`/sync/changes?since=`) — replaced by client polling
//     existing list endpoints with a saved cursor.

export async function registerSyncRoutes(fastify: FastifyInstance) {
  // Legacy /sync/transactions — kept for back-compat (some early tests hit it).
  fastify.post(
    '/sync/transactions',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const body = request.body as { batch?: CommitInput[] };
      if (!Array.isArray(body?.batch) || body.batch.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'batch[] is required');
      }
      if (body.batch.length > 100) {
        return fail(reply, ERROR_CODES.VALIDATION, 'batch size capped at 100');
      }
      const results = [];
      for (const txInput of body.batch) {
        if (!txInput.client_id) {
          results.push({ status: 'error', code: 'VALIDATION', message: 'client_id required for each item' });
          continue;
        }
        const r = await commitTransaction(
          request.db, request.tenantId,
          { sub: request.user!.sub, rol: request.user!.rol },
          request.ip, request.headers['user-agent'], txInput
        );
        if (!r.ok) {
          results.push({ client_id: txInput.client_id, status: 'error', code: r.code, message: r.message });
        } else {
          results.push({
            client_id: txInput.client_id,
            status: r.replay ? 'replay' : 'committed',
            transaction_id: r.transaction.id,
            receipt_number: r.transaction.receiptNumber
          });
        }
      }
      return reply.status(200).send({ data: { results } });
    }
  );

  // ── /sync/operations ──────────────────────────────────────────────────
  fastify.post(
    '/sync/operations',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const body = request.body as {
        device_id?: string;
        ops?: {
          client_op_id?: string;
          type?: string;
          payload?: Record<string, unknown>;
          occurred_at?: string;
        }[];
      };
      if (!Array.isArray(body?.ops) || body.ops.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'ops[] is required');
      }
      if (body.ops.length > 200) {
        return fail(reply, ERROR_CODES.VALIDATION, 'ops[] capped at 200');
      }

      const results: Record<string, unknown>[] = [];
      for (const op of body.ops) {
        if (!op.client_op_id || !op.type) {
          results.push({
            client_op_id: op.client_op_id ?? null,
            status: 'error',
            error: { code: 'VALIDATION', message: 'client_op_id + type required' }
          });
          continue;
        }

        // Idempotency: cached response for same client_op_id is returned as-is.
        const [cached] = await request.db
          .select()
          .from(syncOpLogs)
          .where(
            and(
              eq(syncOpLogs.tenantId, request.tenantId),
              eq(syncOpLogs.clientOpId, op.client_op_id)
            )
          )
          .limit(1);
        if (cached) {
          results.push({ ...(cached.responseJson as Record<string, unknown>), status: 'replay' });
          continue;
        }

        let outcome: Record<string, unknown>;
        try {
          outcome = await dispatch(
            request.db,
            request.tenantId,
            { sub: request.user!.sub, rol: request.user!.rol },
            request.ip,
            request.headers['user-agent'],
            op.type,
            (op.payload ?? {}) as Record<string, unknown>,
            op.client_op_id
          );
        } catch (e) {
          outcome = {
            client_op_id: op.client_op_id,
            status: 'error',
            error: { code: 'INTERNAL', message: e instanceof Error ? e.message : 'unhandled exception' }
          };
        }

        await request.db.insert(syncOpLogs).values({
          tenantId: request.tenantId,
          clientOpId: op.client_op_id,
          opType: op.type,
          responseJson: outcome
        });
        results.push(outcome);
      }

      return reply.status(200).send({
        data: { device_id: body.device_id ?? null, results }
      });
    }
  );

  // ── /sync/snapshot ────────────────────────────────────────────────────
  fastify.get(
    '/sync/snapshot',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const q = request.query as { outlet_id?: string };
      if (!q.outlet_id) {
        return fail(reply, ERROR_CODES.VALIDATION, 'outlet_id is required');
      }
      const [outlet] = await request.db
        .select()
        .from(outlets)
        .where(and(eq(outlets.id, q.outlet_id), eq(outlets.tenantId, request.tenantId)))
        .limit(1);
      if (!outlet) return fail(reply, ERROR_CODES.NOT_FOUND, 'Outlet not found');

      const [productsList, tablesList, customersList, ingredientsList, warehousesList, openShifts, balancesList] =
        await Promise.all([
          request.db.select().from(products).where(eq(products.tenantId, request.tenantId)),
          request.db
            .select()
            .from(restaurantTables)
            .where(
              and(
                eq(restaurantTables.tenantId, request.tenantId),
                eq(restaurantTables.outletId, q.outlet_id)
              )
            ),
          request.db.select().from(customers).where(eq(customers.tenantId, request.tenantId)),
          request.db.select().from(ingredients).where(eq(ingredients.tenantId, request.tenantId)),
          request.db
            .select()
            .from(warehouses)
            .where(
              and(
                eq(warehouses.tenantId, request.tenantId),
                eq(warehouses.outletId, q.outlet_id)
              )
            ),
          request.db
            .select()
            .from(shifts)
            .where(
              and(
                eq(shifts.tenantId, request.tenantId),
                eq(shifts.outletId, q.outlet_id),
                eq(shifts.status, 'open')
              )
            ),
          request.db
            .select()
            .from(ingredientWarehouseBalances)
            .where(eq(ingredientWarehouseBalances.tenantId, request.tenantId))
        ]);

      return reply.send({
        data: {
          version: Date.now(),
          outlet,
          open_shifts: openShifts,
          products: productsList,
          tables: tablesList,
          customers: customersList,
          ingredients: ingredientsList,
          warehouses: warehousesList,
          balances: balancesList
        }
      });
    }
  );
}

// Op-type dispatcher. Pure function so unit tests can drive it directly.
async function dispatch(
  db: NodePgDatabase,
  tenantId: string,
  actor: { sub: string; rol: readonly string[] },
  ip: string | undefined,
  userAgent: string | undefined,
  type: string,
  payload: Record<string, unknown>,
  clientOpId: string
): Promise<Record<string, unknown>> {
  switch (type) {
    case 'transaction.create': {
      const input = payload as CommitInput;
      // Reuse client_op_id as the tx client_id when the client didn't send one
      // — gives us idempotency at the pos_transaction layer too.
      if (!input.client_id) input.client_id = clientOpId;
      const r = await commitTransaction(db, tenantId, actor, ip, userAgent, input);
      if (!r.ok) {
        return {
          client_op_id: clientOpId,
          status: 'conflict',
          conflict: { type: r.code, message: r.message, details: r.details ?? null }
        };
      }
      return {
        client_op_id: clientOpId,
        status: 'ok',
        server_state: {
          transaction_id: r.transaction.id,
          receipt_number: r.transaction.receiptNumber,
          tx_status: r.transaction.status,
          grand_total: r.transaction.grandTotal,
          replay: r.replay
        }
      };
    }

    case 'shift.open': {
      const outletId = String(payload.outlet_id ?? '');
      if (!outletId) {
        return { client_op_id: clientOpId, status: 'error', error: { code: 'VALIDATION', message: 'outlet_id required' } };
      }
      const [outlet] = await db
        .select({ id: outlets.id })
        .from(outlets)
        .where(and(eq(outlets.id, outletId), eq(outlets.tenantId, tenantId)))
        .limit(1);
      if (!outlet) {
        return { client_op_id: clientOpId, status: 'error', error: { code: 'NOT_FOUND', message: 'outlet not found' } };
      }
      const [existing] = await db
        .select({ id: shifts.id })
        .from(shifts)
        .where(
          and(
            eq(shifts.tenantId, tenantId),
            eq(shifts.outletId, outletId),
            eq(shifts.userId, actor.sub),
            eq(shifts.status, 'open')
          )
        )
        .limit(1);
      if (existing) {
        return {
          client_op_id: clientOpId,
          status: 'conflict',
          conflict: { type: 'SHIFT_ALREADY_OPEN', existing_shift_id: existing.id }
        };
      }
      const [created] = await db
        .insert(shifts)
        .values({
          tenantId,
          outletId,
          userId: actor.sub,
          openingFloat: String(payload.opening_float ?? '0')
        })
        .returning();
      await recordAudit(db, tenantId, {
        actorId: actor.sub, actorRole: actor.rol[0] ?? 'UNKNOWN',
        action: 'pos.shift.open',
        resourceType: 'shift', resourceId: created.id,
        diff: { after: { outlet_id: outletId, via_sync: true } },
        ip, userAgent
      });
      return { client_op_id: clientOpId, status: 'ok', server_state: { shift_id: created.id } };
    }

    case 'cash_drawer.movement': {
      const shiftId = String(payload.shift_id ?? '');
      const mvType = String(payload.type ?? '');
      const amount = String(payload.amount ?? '');
      if (!shiftId || !mvType || !amount) {
        return { client_op_id: clientOpId, status: 'error', error: { code: 'VALIDATION', message: 'shift_id + type + amount required' } };
      }
      if (!['pay_in', 'pay_out', 'drop'].includes(mvType)) {
        return { client_op_id: clientOpId, status: 'error', error: { code: 'VALIDATION', message: 'invalid movement type' } };
      }
      const [shift] = await db
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, shiftId), eq(shifts.tenantId, tenantId)))
        .limit(1);
      if (!shift) {
        return { client_op_id: clientOpId, status: 'error', error: { code: 'NOT_FOUND', message: 'shift not found' } };
      }
      if (shift.status !== 'open') {
        return { client_op_id: clientOpId, status: 'conflict', conflict: { type: 'SHIFT_CLOSED' } };
      }
      const [movement] = await db
        .insert(cashDrawerMovements)
        .values({
          tenantId,
          shiftId,
          outletId: shift.outletId,
          type: mvType,
          amount,
          reason: payload.reason ? String(payload.reason) : null,
          performedBy: actor.sub
        })
        .returning();
      return { client_op_id: clientOpId, status: 'ok', server_state: { movement_id: movement.id } };
    }

    default:
      return {
        client_op_id: clientOpId,
        status: 'error',
        error: { code: 'VALIDATION', message: `unsupported op type: ${type}` }
      };
  }
}
