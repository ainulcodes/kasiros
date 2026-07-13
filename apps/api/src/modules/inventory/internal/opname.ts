import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  ingredients,
  warehouses,
  stockMovements,
  ingredientWarehouseBalances,
  opnameSessions,
  opnameLines,
  chartOfAccounts,
  journals,
  journalLines
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { enqueueEvent } from '../../../lib/events.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';

// TECHNICAL_DESIGN §10.4 — Stock Opname (physical count → variance).
//
// open  → snapshot qty_system per ingredient in the warehouse
// counts→ field counters submit qty_counted (status 'counting')
// commit→ per counted line: variance = counted − system; non-zero variance
//         posts an adj_plus/adj_minus movement + balance update; the summed
//         variance value posts ONE adjustment journal:
//           net loss : Dr 6-1900 Kerugian/Selisih Stok ; Cr 1-1500 Persediaan
//           net gain : Dr 1-1500 Persediaan            ; Cr 6-1900 (contra)
//         (a stock surplus credits the same Selisih account — a "negative
//          loss" — rather than inventing a separate gain account.)
// cancel→ discard, no side effects.
//
// Uncounted lines (qty_counted still null) are treated as "not inspected" and
// skipped at commit — they are NOT assumed to be zero.

export async function registerOpnameRoutes(fastify: FastifyInstance) {
  // Open a session — snapshots current on-hand.
  fastify.post(
    '/opname/sessions',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        warehouse_id?: string;
        ingredient_ids?: string[];
        notes?: string;
      };
      if (!body?.warehouse_id) {
        return fail(reply, ERROR_CODES.VALIDATION, 'warehouse_id is required');
      }
      const [warehouse] = await request.db
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, body.warehouse_id), eq(warehouses.tenantId, request.tenantId)))
        .limit(1);
      if (!warehouse) return fail(reply, ERROR_CODES.NOT_FOUND, 'Warehouse not found');

      const balFilters = [
        eq(ingredientWarehouseBalances.tenantId, request.tenantId),
        eq(ingredientWarehouseBalances.warehouseId, warehouse.id)
      ];
      if (body.ingredient_ids?.length) {
        balFilters.push(inArray(ingredientWarehouseBalances.ingredientId, body.ingredient_ids));
      }
      const balances = await request.db
        .select()
        .from(ingredientWarehouseBalances)
        .where(and(...balFilters));

      if (balances.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'no stock balances to count in this warehouse');
      }

      // WAC snapshot per ingredient for variance valuation.
      const ingIds = balances.map((b) => b.ingredientId);
      const ingRows = await request.db
        .select()
        .from(ingredients)
        .where(
          and(eq(ingredients.tenantId, request.tenantId), inArray(ingredients.id, ingIds))
        );
      const wacById = new Map(ingRows.map((i) => [i.id, Number(i.weightedAvgCost ?? 0)]));

      const [session] = await request.db
        .insert(opnameSessions)
        .values({
          tenantId: request.tenantId,
          warehouseId: warehouse.id,
          status: 'open',
          notes: body.notes,
          openedBy: request.user!.sub
        })
        .returning();

      const insertedLines = await request.db
        .insert(opnameLines)
        .values(
          balances.map((b) => ({
            sessionId: session.id,
            tenantId: request.tenantId,
            ingredientId: b.ingredientId,
            qtySystem: b.qtyOnHand,
            unitCost: String(wacById.get(b.ingredientId) ?? 0)
          }))
        )
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.opname.open',
        resourceType: 'opname_session',
        resourceId: session.id,
        diff: { after: { warehouse_id: warehouse.id, lines: insertedLines.length } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: { ...session, lines: insertedLines } });
    }
  );

  // Count sheet.
  fastify.get(
    '/opname/sessions/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [session] = await request.db
        .select()
        .from(opnameSessions)
        .where(and(eq(opnameSessions.id, id), eq(opnameSessions.tenantId, request.tenantId)))
        .limit(1);
      if (!session) return fail(reply, ERROR_CODES.NOT_FOUND, 'Opname session not found');
      const lines = await request.db
        .select()
        .from(opnameLines)
        .where(eq(opnameLines.sessionId, id));
      return { data: { ...session, lines } };
    }
  );

  fastify.get(
    '/opname/sessions',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(opnameSessions)
        .where(eq(opnameSessions.tenantId, request.tenantId))
        .orderBy(desc(opnameSessions.openedAt))
        .limit(100);
      return { data: list };
    }
  );

  // Submit counts (per-line or bulk).
  fastify.post(
    '/opname/sessions/:id/counts',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        counts?: { ingredient_id: string; qty_counted: string }[];
      };
      if (!body?.counts?.length) {
        return fail(reply, ERROR_CODES.VALIDATION, 'counts[] is required');
      }
      const [session] = await request.db
        .select()
        .from(opnameSessions)
        .where(and(eq(opnameSessions.id, id), eq(opnameSessions.tenantId, request.tenantId)))
        .limit(1);
      if (!session) return fail(reply, ERROR_CODES.NOT_FOUND, 'Opname session not found');
      if (session.status !== 'open' && session.status !== 'counting') {
        return fail(reply, ERROR_CODES.VALIDATION, `cannot count a ${session.status} session`);
      }

      for (const c of body.counts) {
        if (c.qty_counted === undefined || Number(c.qty_counted) < 0) {
          return fail(reply, ERROR_CODES.VALIDATION, 'qty_counted must be >= 0');
        }
        await request.db
          .update(opnameLines)
          .set({ qtyCounted: String(Number(c.qty_counted)) })
          .where(
            and(
              eq(opnameLines.sessionId, id),
              eq(opnameLines.ingredientId, c.ingredient_id)
            )
          );
      }
      if (session.status === 'open') {
        await request.db
          .update(opnameSessions)
          .set({ status: 'counting' })
          .where(eq(opnameSessions.id, id));
      }

      const lines = await request.db
        .select()
        .from(opnameLines)
        .where(eq(opnameLines.sessionId, id));
      return { data: { id, status: 'counting', lines } };
    }
  );

  // Commit — apply variances + post the adjustment journal.
  fastify.post(
    '/opname/sessions/:id/commit',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [session] = await request.db
        .select()
        .from(opnameSessions)
        .where(and(eq(opnameSessions.id, id), eq(opnameSessions.tenantId, request.tenantId)))
        .limit(1);
      if (!session) return fail(reply, ERROR_CODES.NOT_FOUND, 'Opname session not found');
      if (session.status !== 'open' && session.status !== 'counting') {
        return fail(reply, ERROR_CODES.VALIDATION, `session is ${session.status}, cannot commit`);
      }

      const [warehouse] = await request.db
        .select()
        .from(warehouses)
        .where(
          and(
            eq(warehouses.id, session.warehouseId),
            eq(warehouses.tenantId, request.tenantId)
          )
        )
        .limit(1);
      if (!warehouse) return fail(reply, ERROR_CODES.NOT_FOUND, 'Warehouse not found');

      const lines = await request.db
        .select()
        .from(opnameLines)
        .where(eq(opnameLines.sessionId, id));

      // Stock-unit per ingredient for the adjustment movements.
      const ingRows = lines.length
        ? await request.db
            .select()
            .from(ingredients)
            .where(
              and(
                eq(ingredients.tenantId, request.tenantId),
                inArray(
                  ingredients.id,
                  lines.map((l) => l.ingredientId)
                )
              )
            )
        : [];
      const stockUnitById = new Map(ingRows.map((i) => [i.id, i.stockUnitId]));

      let varianceValue = 0;
      let adjusted = 0;
      for (const line of lines) {
        if (line.qtyCounted === null || line.qtyCounted === undefined) continue; // not inspected
        const variance = Number(line.qtyCounted) - Number(line.qtySystem);
        if (variance === 0) {
          await request.db
            .update(opnameLines)
            .set({ variance: '0' })
            .where(eq(opnameLines.id, line.id));
          continue;
        }

        const [movement] = await request.db
          .insert(stockMovements)
          .values({
            tenantId: request.tenantId,
            outletId: warehouse.outletId,
            warehouseId: session.warehouseId,
            ingredientId: line.ingredientId,
            movementType: variance > 0 ? 'adj_plus' : 'adj_minus',
            qtyChange: String(variance),
            unitId: stockUnitById.get(line.ingredientId) ?? line.ingredientId,
            referenceType: 'opname',
            referenceId: session.id,
            performedBy: request.user!.sub
          })
          .returning();

        await request.db
          .update(ingredientWarehouseBalances)
          .set({
            qtyOnHand: sql`${ingredientWarehouseBalances.qtyOnHand} + ${String(variance)}`,
            lastMovementAt: new Date()
          })
          .where(
            and(
              eq(ingredientWarehouseBalances.tenantId, request.tenantId),
              eq(ingredientWarehouseBalances.ingredientId, line.ingredientId),
              eq(ingredientWarehouseBalances.warehouseId, session.warehouseId)
            )
          );

        varianceValue += variance * Number(line.unitCost);
        adjusted += 1;
        await request.db
          .update(opnameLines)
          .set({ variance: String(variance), movementId: movement.id })
          .where(eq(opnameLines.id, line.id));
      }

      // ── Adjustment journal (only if there is a net value) ──────────────
      let journalId: string | null = null;
      if (Math.abs(varianceValue) > 0.00005) {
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
        const coaSelisih = coa.get('6-1900');

        if (coaInventory && coaSelisih) {
          const abs = Math.abs(varianceValue);
          const dayKey =
            today.getUTCFullYear() * 10000 +
            (today.getUTCMonth() + 1) * 100 +
            today.getUTCDate();
          const isLoss = varianceValue < 0;
          const [journal] = await request.db
            .insert(journals)
            .values({
              tenantId: request.tenantId,
              periodId: period.id,
              journalType: 'adjustment',
              sourceType: 'opname',
              sourceId: session.id,
              referenceNo: `JA-${dayKey}-${newId().slice(-6)}`,
              date: today.toISOString().slice(0, 10),
              description: `Stock opname ${session.id}`,
              totalDebit: String(abs),
              totalCredit: String(abs),
              status: 'posted',
              postedAt: new Date(),
              postedBy: request.user!.sub
            })
            .returning();
          journalId = journal.id;

          await request.db.insert(journalLines).values(
            isLoss
              ? [
                  {
                    journalId: journal.id,
                    tenantId: request.tenantId,
                    accountId: coaSelisih,
                    debit: String(abs),
                    credit: '0',
                    description: 'Kerugian / selisih stok (opname)'
                  },
                  {
                    journalId: journal.id,
                    tenantId: request.tenantId,
                    accountId: coaInventory,
                    debit: '0',
                    credit: String(abs),
                    description: 'Persediaan bahan baku'
                  }
                ]
              : [
                  {
                    journalId: journal.id,
                    tenantId: request.tenantId,
                    accountId: coaInventory,
                    debit: String(abs),
                    credit: '0',
                    description: 'Persediaan bahan baku (surplus opname)'
                  },
                  {
                    journalId: journal.id,
                    tenantId: request.tenantId,
                    accountId: coaSelisih,
                    debit: '0',
                    credit: String(abs),
                    description: 'Selisih stok (surplus)'
                  }
                ]
          );
        }
      }

      const [updated] = await request.db
        .update(opnameSessions)
        .set({
          status: 'committed',
          varianceValue: String(varianceValue),
          journalId,
          committedBy: request.user!.sub,
          committedAt: new Date()
        })
        .where(eq(opnameSessions.id, id))
        .returning();

      await enqueueEvent(request.db, request.tenantId, 'inventory.opname.committed', {
        schema_version: 1,
        session_id: session.id,
        warehouse_id: session.warehouseId,
        journal_id: journalId,
        variance_value: String(varianceValue),
        adjusted_lines: adjusted
      });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.opname.commit',
        resourceType: 'opname_session',
        resourceId: session.id,
        diff: { after: { variance_value: varianceValue, adjusted_lines: adjusted, journal_id: journalId } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: updated };
    }
  );

  fastify.post(
    '/opname/sessions/:id/cancel',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [session] = await request.db
        .select()
        .from(opnameSessions)
        .where(and(eq(opnameSessions.id, id), eq(opnameSessions.tenantId, request.tenantId)))
        .limit(1);
      if (!session) return fail(reply, ERROR_CODES.NOT_FOUND, 'Opname session not found');
      if (session.status === 'committed') {
        return fail(reply, ERROR_CODES.VALIDATION, 'a committed session cannot be cancelled');
      }
      const [updated] = await request.db
        .update(opnameSessions)
        .set({ status: 'cancelled' })
        .where(eq(opnameSessions.id, id))
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.opname.cancel',
        resourceType: 'opname_session',
        resourceId: session.id,
        diff: { before: { status: session.status }, after: { status: 'cancelled' } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updated };
    }
  );
}

