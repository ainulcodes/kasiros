import type { FastifyInstance } from "fastify";
import { and, eq } from 'drizzle-orm';
import { newId } from '@kasiros/ids';
import { recipes, recipeIngredients, products, ingredients } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// Sprint 4: single-level recipes (product → ingredient list with qty).
// Sprint 8 layers in multi-level BOM (intermediate_product), waste_factor handling
// in recipe explosion, and version history.

export async function registerRecipeRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/recipes',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { product_id?: string };
      const filters = [eq(recipes.tenantId, request.tenantId)];
      if (q.product_id) filters.push(eq(recipes.productId, q.product_id));
      const list = await request.db
        .select()
        .from(recipes)
        .where(and(...filters));
      return { data: list };
    }
  );

  fastify.get(
    '/recipes/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [recipe] = await request.db
        .select()
        .from(recipes)
        .where(and(eq(recipes.id, id), eq(recipes.tenantId, request.tenantId)))
        .limit(1);
      if (!recipe) return fail(reply, ERROR_CODES.NOT_FOUND, 'Recipe not found');

      const items = await request.db
        .select()
        .from(recipeIngredients)
        .where(and(eq(recipeIngredients.recipeId, id), eq(recipeIngredients.tenantId, request.tenantId)));
      return { data: { ...recipe, ingredients: items } };
    }
  );

  // POST /v1/inventory/recipes — create a recipe + its ingredient list in one tx.
  // Body: { product_id, yield_qty, yield_unit_id, ingredients: [{ingredient_id, qty, unit_id, ...}] }
  fastify.post(
    '/recipes',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        product_id?: string;
        variant_id?: string;
        yield_qty?: string;
        yield_unit_id?: string;
        ingredients?: {
          ingredient_id: string;
          qty: string;
          unit_id: string;
          waste_factor_pct?: string;
          is_optional?: boolean;
          alt_ingredient_id?: string;
          notes?: string;
        }[];
      };

      if (!body?.product_id && !body?.variant_id) {
        return fail(reply, ERROR_CODES.VALIDATION, 'product_id or variant_id is required');
      }
      if (!body.yield_unit_id) {
        return fail(reply, ERROR_CODES.VALIDATION, 'yield_unit_id is required');
      }
      if (!body.ingredients || body.ingredients.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'at least one ingredient is required');
      }

      // Validate referenced product belongs to this tenant
      if (body.product_id) {
        const [product] = await request.db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.id, body.product_id), eq(products.tenantId, request.tenantId)))
          .limit(1);
        if (!product) return fail(reply, ERROR_CODES.NOT_FOUND, 'Product not found');
      }

      // Validate every ingredient belongs to this tenant
      for (const item of body.ingredients) {
        const [ing] = await request.db
          .select({ id: ingredients.id })
          .from(ingredients)
          .where(and(eq(ingredients.id, item.ingredient_id), eq(ingredients.tenantId, request.tenantId)))
          .limit(1);
        if (!ing) {
          return fail(reply, ERROR_CODES.VALIDATION, `unknown ingredient: ${item.ingredient_id}`);
        }
      }

      const [recipe] = await request.db
        .insert(recipes)
        .values({
          tenantId: request.tenantId,
          productId: body.product_id,
          variantId: body.variant_id,
          yieldQty: body.yield_qty ?? '1',
          yieldUnitId: body.yield_unit_id,
          createdBy: request.user!.sub
        })
        .returning();

      const items = await request.db
        .insert(recipeIngredients)
        .values(
          body.ingredients.map((i) => ({
            id: newId(),
            recipeId: recipe.id,
            tenantId: request.tenantId,
            ingredientId: i.ingredient_id,
            qty: i.qty,
            unitId: i.unit_id,
            wasteFactorPct: i.waste_factor_pct ?? '0',
            isOptional: i.is_optional ?? false,
            altIngredientId: i.alt_ingredient_id,
            notes: i.notes
          }))
        )
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'inventory.recipe.create',
        resourceType: 'recipe',
        resourceId: recipe.id,
        diff: { after: { product_id: recipe.productId, ingredients: items.length } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: { ...recipe, ingredients: items } });
    }
  );
}
