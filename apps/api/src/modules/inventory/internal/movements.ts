import type { FastifyInstance } from "fastify";
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { ingredients, warehouses, stockMovements, ingredientWarehouseBalances } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

const ALLOWED_TYPES = new Set([
  'in_manual',
  'out_manual',
  'adj_plus',
  'adj_minus',
  'opening'
]);

export async function registerStockRoutes(fastify: FastifyInstance) {
  // POST /v1/inventory/stock-movements — manual adjustment / opening stock entry.
  // Updates the materialized balance in the SAME transaction so the ledger and
  // balance never drift (TECHNICAL_DESIGN §8.1).
  fastify.post(
    '/stock-movements',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        warehouse_id?: string;
        ingredient_id?: string;
        movement_type?: string;
        qty_change?: string;
        unit_cost?: string;
        reference_type?: string;
        reference_id?: string;
        notes?: string;
      };

      if (!body?.warehouse_id || !body.ingredient_id || body.qty_change === undefined) {
        return fail(reply, ERROR_CODES.VALIDATION, 'warehouse_id, ingredient_id, qty_change are required');
      }
      const movementType = body.movement_type ?? 'in_manual';
      if (!ALLOWED_TYPES.has(movementType)) {
        return fail(reply, ERROR_CODES.VALIDATION, `movement_type must be one of ${[...ALLOWED_TYPES].join(', ')}`);
      }

      // Resolve outlet_id + stock_unit_id from the warehouse + ingredient so the
      // caller doesn't have to.
      const [warehouse] = await request.db
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, body.warehouse_id), eq(warehouses.tenantId, request.tenantId)))
        .limit(1);
      if (!warehouse) return fail(reply, ERROR_CODES.NOT_FOUND, 'Warehouse not found');

      const [ingredient] = await request.db
        .select()
        .from(ingredients)
        .where(and(eq(ingredients.id, body.ingredient_id), eq(ingredients.tenantId, request.tenantId)))
        .limit(1);
      if (!ingredient) return fail(reply, ERROR_CODES.NOT_FOUND, 'Ingredient not found');

      const qty = body.qty_change;

      const [movement] = await request.db
        .insert(stockMovements)
        .values({
          tenantId: request.tenantId,
          outletId: warehouse.outletId,
          warehouseId: warehouse.id,
          ingredientId: ingredient.id,
          movementType,
          qtyChange: qty,
          unitId: ingredient.stockUnitId,
          unitCost: body.unit_cost ?? null,
          totalCost: body.unit_cost ? String(Number(qty) * Number(body.unit_cost)) : null,
          referenceType: body.reference_type ?? movementType,
          referenceId: body.reference_id,
          performedBy: request.user!.sub,
          notes: body.notes
        })
        .returning();

      // Update materialized balance atomically.
      await request.db
        .insert(ingredientWarehouseBalances)
        .values({
          tenantId: request.tenantId,
          ingredientId: ingredient.id,
          warehouseId: warehouse.id,
          qtyOnHand: qty,
          lastMovementAt: new Date()
        })
        .onConflictDoUpdate({
          target: [ingredientWarehouseBalances.ingredientId, ingredientWarehouseBalances.warehouseId],
          set: {
            qtyOnHand: sql`${ingredientWarehouseBalances.qtyOnHand} + ${qty}`,
            lastMovementAt: new Date()
          }
        });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.movement.create',
        resourceType: 'stock_movement',
        resourceId: movement.id,
        diff: { after: { ingredient_id: ingredient.id, warehouse_id: warehouse.id, qty_change: qty, type: movementType } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: movement });
    }
  );

  // GET /v1/inventory/stock-movements?ingredient_id=&warehouse_id=&limit=
  // Returns the recent movement ledger as the "audit trail" for the materialised
  // balance. Append-only at the DB level, so this is also tamper-evident.
  fastify.get(
    '/stock-movements',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as {
        warehouse_id?: string;
        ingredient_id?: string;
        types?: string;       // comma-separated movement_type values
        from?: string;        // YYYY-MM-DD inclusive
        to?: string;          // YYYY-MM-DD inclusive
        limit?: string;
      };
      const filters = [eq(stockMovements.tenantId, request.tenantId)];
      if (q.warehouse_id) filters.push(eq(stockMovements.warehouseId, q.warehouse_id));
      if (q.ingredient_id) filters.push(eq(stockMovements.ingredientId, q.ingredient_id));
      if (q.types) {
        const list = q.types.split(',').map((s) => s.trim()).filter(Boolean);
        if (list.length > 0) filters.push(inArray(stockMovements.movementType, list));
      }
      if (q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from)) {
        filters.push(gte(stockMovements.occurredAt, new Date(`${q.from}T00:00:00Z`)));
      }
      if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) {
        filters.push(lte(stockMovements.occurredAt, new Date(`${q.to}T23:59:59.999Z`)));
      }
      const limit = Math.min(Number(q.limit ?? '100'), 500);

      const list = await request.db
        .select()
        .from(stockMovements)
        .where(and(...filters))
        .orderBy(desc(stockMovements.occurredAt))
        .limit(limit);
      return { data: list };
    }
  );

  // GET /v1/inventory/stock-balances?warehouse_id=&ingredient_id=
  fastify.get(
    '/stock-balances',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { warehouse_id?: string; ingredient_id?: string };
      const filters = [eq(ingredientWarehouseBalances.tenantId, request.tenantId)];
      if (q.warehouse_id) filters.push(eq(ingredientWarehouseBalances.warehouseId, q.warehouse_id));
      if (q.ingredient_id) filters.push(eq(ingredientWarehouseBalances.ingredientId, q.ingredient_id));

      const list = await request.db
        .select()
        .from(ingredientWarehouseBalances)
        .where(and(...filters));
      return { data: list };
    }
  );

  // POST /v1/inventory/stock-balances:rebuild — admin tool: rebuilds balances
  // from the ledger via the inventory_rebuild_balance(tenant_id) function.
  fastify.post(
    '/stock-balances:rebuild',
    { preHandler: requirePermission('master.product.write') },
    async (request) => {
      await request.db.execute(sql`SELECT inventory_rebuild_balance(${request.tenantId})`);
      const after = await request.db
        .select()
        .from(ingredientWarehouseBalances)
        .where(eq(ingredientWarehouseBalances.tenantId, request.tenantId));

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.balance.rebuild',
        resourceType: 'tenant',
        resourceId: request.tenantId,
        diff: { after: { rebuilt_rows: after.length } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: { rebuilt_rows: after.length } };
    }
  );
}
