import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';

import { parseMoney } from '@kasiros/money';
import {
  products,
  productAttributeGroups,
  productAttributeValues,
  productVariants,
  variantAttributeValues
} from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// TECHNICAL_DESIGN §7.5 — variant generator + 256 hard cap.
// Only basic shape for Sprint 3: attribute groups + values + cartesian generate.
// Sprint 7 layers in scheduled prices, tier prices, media, etc.

const VARIANT_LIMIT = 256;

export async function registerVariantRoutes(fastify: FastifyInstance) {
  // List variants for a product
  fastify.get(
    '/products/:id/variants',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const { id } = request.params as { id: string };
      const list = await request.db
        .select()
        .from(productVariants)
        .where(
          and(eq(productVariants.tenantId, request.tenantId), eq(productVariants.productId, id))
        );
      return { data: list };
    }
  );

  // Manage attribute groups (the inputs to the generator)
  fastify.post(
    '/products/:id/attribute-groups',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        is_required?: boolean;
        is_multi_select?: boolean;
        sort_order?: number;
        values?: { name: string; price_modifier?: string; is_default?: boolean }[];
      };
      if (!body?.name) return fail(reply, ERROR_CODES.VALIDATION, 'name is required');

      const [product] = await request.db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.id, id), eq(products.tenantId, request.tenantId)))
        .limit(1);
      if (!product) return fail(reply, ERROR_CODES.NOT_FOUND, 'Product not found');

      const [group] = await request.db
        .insert(productAttributeGroups)
        .values({
          productId: id,
          tenantId: request.tenantId,
          name: body.name,
          isRequired: body.is_required ?? true,
          isMultiSelect: body.is_multi_select ?? false,
          sortOrder: body.sort_order ?? 0
        })
        .returning();

      const valuesToInsert = (body.values ?? []).map((v) => ({
        groupId: group.id,
        tenantId: request.tenantId,
        name: v.name,
        priceModifier: parseMoney(v.price_modifier ?? '0', { allowNegative: true }),
        isDefault: v.is_default ?? false
      }));
      let createdValues: typeof productAttributeValues.$inferSelect[] = [];
      if (valuesToInsert.length > 0) {
        createdValues = await request.db
          .insert(productAttributeValues)
          .values(valuesToInsert)
          .returning();
      }

      return reply.status(201).send({ data: { group, values: createdValues } });
    }
  );

  // Cartesian variant generator. Body: { groups: [{ group_id, value_ids: [...] }, ...] }
  // Per §7.5 — UPSERT by (product_id, attr_signature); cap 256 total per product.
  fastify.post(
    '/products/:id/variants/generate',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        groups: { group_id: string; value_ids: string[] }[];
      };
      if (!body?.groups || !Array.isArray(body.groups) || body.groups.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'groups[] is required');
      }

      const [product] = await request.db
        .select({ id: products.id, sku: products.sku })
        .from(products)
        .where(and(eq(products.id, id), eq(products.tenantId, request.tenantId)))
        .limit(1);
      if (!product) return fail(reply, ERROR_CODES.NOT_FOUND, 'Product not found');

      // Validate every value_id resolves to an attribute value owned by this tenant.
      const allValueIds = body.groups.flatMap((g) => g.value_ids);
      if (allValueIds.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'each group needs at least one value_id');
      }
      const valueRows = await request.db
        .select()
        .from(productAttributeValues)
        .where(
          and(
            eq(productAttributeValues.tenantId, request.tenantId),
            inArray(productAttributeValues.id, allValueIds)
          )
        );
      const valueById = new Map(valueRows.map((v) => [v.id, v]));
      for (const vid of allValueIds) {
        if (!valueById.has(vid)) {
          return fail(reply, ERROR_CODES.VALIDATION, `unknown attribute value: ${vid}`);
        }
      }

      // Cartesian product across groups.
      const combinations = cartesian(body.groups.map((g) => g.value_ids));
      if (combinations.length > VARIANT_LIMIT) {
        return reply.status(422).send({
          error: {
            code: 'VARIANT_LIMIT_EXCEEDED',
            message: `Variant cap exceeded (${combinations.length} > ${VARIANT_LIMIT}). Consider splitting into separate products (TECHNICAL_DESIGN §7.1).`,
            details: { requested: combinations.length, limit: VARIANT_LIMIT }
          }
        });
      }

      // Existing variants in this product, keyed by attr_signature, so we UPSERT.
      const existing = await request.db
        .select()
        .from(productVariants)
        .where(
          and(
            eq(productVariants.tenantId, request.tenantId),
            eq(productVariants.productId, id)
          )
        );
      const existingBySig = new Map(existing.filter((v) => v.attrSignature).map((v) => [v.attrSignature!, v]));

      let nextVariantNumber = existing.length + 1;
      const created: typeof productVariants.$inferSelect[] = [];
      const skipped: string[] = [];

      for (const combo of combinations) {
        const signature = signatureFor(combo);
        if (existingBySig.has(signature)) {
          skipped.push(existingBySig.get(signature)!.id);
          continue;
        }

        const variantSku = `${product.sku}-V${String(nextVariantNumber).padStart(3, '0')}`;
        const variantName = combo.map((vid) => valueById.get(vid)!.name).join(' - ');

        const [variant] = await request.db
          .insert(productVariants)
          .values({
            productId: id,
            tenantId: request.tenantId,
            sku: variantSku,
            name: variantName,
            attrSignature: signature
          })
          .returning();
        created.push(variant);

        await request.db.insert(variantAttributeValues).values(
          combo.map((vid) => ({
            variantId: variant.id,
            valueId: vid,
            tenantId: request.tenantId
          }))
        );

        nextVariantNumber += 1;
      }

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'master.variants.generate',
        resourceType: 'product',
        resourceId: id,
        diff: { after: { generated: created.length, skipped: skipped.length } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({
        data: {
          created: created.length,
          skipped: skipped.length,
          variants: created
        }
      });
    }
  );
}

function cartesian(arrays: string[][]): string[][] {
  return arrays.reduce<string[][]>(
    (acc, arr) => acc.flatMap((prev) => arr.map((v) => [...prev, v])),
    [[]]
  );
}

function signatureFor(valueIds: readonly string[]): string {
  // Deterministic — sort then sha256 the joined ids. §7.5.
  return createHash('sha256').update([...valueIds].sort().join('|')).digest('hex');
}
