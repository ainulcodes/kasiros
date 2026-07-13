import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { ingredients, units } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

export async function registerIngredientRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/ingredients',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(ingredients)
        .where(and(eq(ingredients.tenantId, request.tenantId), isNull(ingredients.deletedAt)));
      return { data: list };
    }
  );

  fastify.post(
    '/ingredients',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        sku?: string;
        name?: string;
        stock_unit_id?: string;
        category_id?: string;
        purchase_unit_id?: string;
        conversion_factor?: string;
        min_stock?: string;
        reorder_point?: string;
      };
      if (!body?.name) return fail(reply, ERROR_CODES.VALIDATION, 'name is required');

      // Resolve a sensible default stock_unit if the caller didn't supply one
      // (system 'g' for raw ingredients, since most kitchen recipes are weight-based).
      const stockUnitId = body.stock_unit_id ?? (await defaultStockUnit(request));
      if (!stockUnitId) {
        return fail(reply, ERROR_CODES.VALIDATION, 'stock_unit_id is required (no default available)');
      }

      const [created] = await request.db
        .insert(ingredients)
        .values({
          tenantId: request.tenantId,
          sku: body.sku?.trim() || `ING-${Date.now()}`,
          name: body.name,
          categoryId: body.category_id,
          stockUnitId,
          purchaseUnitId: body.purchase_unit_id,
          conversionFactor: body.conversion_factor ?? '1',
          minStock: body.min_stock ?? '0',
          reorderPoint: body.reorder_point ?? null
        })
        .returning();
      await audit(request, 'inventory.ingredient.create', 'ingredient', created.id, {
        sku: created.sku,
        name: created.name
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/ingredients/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        min_stock?: string;
        reorder_point?: string;
        status?: string;
      };
      const [updated] = await request.db
        .update(ingredients)
        .set({
          name: body.name,
          minStock: body.min_stock,
          reorderPoint: body.reorder_point,
          status: body.status,
          updatedAt: new Date()
        })
        .where(and(eq(ingredients.id, id), eq(ingredients.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Ingredient not found');
      await audit(request, 'inventory.ingredient.update', 'ingredient', id, body);
      return { data: updated };
    }
  );

  fastify.delete(
    '/ingredients/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [updated] = await request.db
        .update(ingredients)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(ingredients.id, id), eq(ingredients.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Ingredient not found');
      await audit(request, 'inventory.ingredient.delete', 'ingredient', id, null);
      return { data: { id, deleted: true } };
    }
  );
}

async function defaultStockUnit(request: FastifyRequest): Promise<string | undefined> {
  const [row] = await request.db
    .select({ id: units.id })
    .from(units)
    .where(eq(units.code, 'g'))
    .limit(1);
  return row?.id;
}

async function audit(
  request: FastifyRequest,
  action: string,
  resourceType: string,
  resourceId: string,
  diff: Record<string, unknown> | null
): Promise<void> {
  await recordAudit(request.db, request.tenantId, {
    actorId: request.user!.sub,
    actorRole: request.user!.rol[0] ?? 'UNKNOWN',
    action,
    resourceType,
    resourceId,
    diff: diff ? { after: diff } : null,
    ip: request.ip,
    userAgent: request.headers['user-agent']
  });
}
