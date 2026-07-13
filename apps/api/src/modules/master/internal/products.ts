import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { newId } from '@kasiros/ids';
import { parseMoney } from '@kasiros/money';
import {
  products,
  departments,
  categories,
  taxClasses,
  units,
  productAttributeGroups,
  productAttributeValues,
  productVariants
} from '@kasiros/db';
import { enqueueEvent } from '../../../lib/events.js';
import { recordAudit } from '../../../lib/audit.js';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';

// Product CRUD with FK-validated department/category/subcategory/unit/tax_class
// and Postgres FTS via the `search_vector` column maintained by trigger.

export async function registerProductRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as {
        q?: string;
        department_id?: string;
        category_id?: string;
        status?: string;
        limit?: string;
      };
      const filters = [eq(products.tenantId, request.tenantId), isNull(products.deletedAt)];
      if (q.department_id) filters.push(eq(products.departmentId, q.department_id));
      if (q.category_id) filters.push(eq(products.categoryId, q.category_id));
      if (q.status) filters.push(eq(products.status, q.status));

      let query = request.db
        .select()
        .from(products)
        .where(and(...filters))
        .$dynamic();

      if (q.q && q.q.trim().length > 0) {
        const term = q.q.trim();
        // Plain query — websearch_to_tsquery handles user-style input gracefully.
        query = query
          .where(
            and(
              ...filters,
              sql`${products.searchVector} @@ websearch_to_tsquery('simple', ${term})`
            )
          )
          .orderBy(desc(sql`ts_rank(${products.searchVector}, websearch_to_tsquery('simple', ${term}))`));
      } else {
        query = query.orderBy(desc(products.createdAt));
      }

      const limit = Math.min(Number(q.limit ?? '50'), 200);
      const list = await query.limit(limit);
      return { data: list };
    }
  );

  // Per TECHNICAL_DESIGN §7.4 row 6: GET /products/:id returns the full doc —
  // product + attribute groups (with values) + variants. Recipe + media join later.
  fastify.get(
    '/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [product] = await request.db
        .select()
        .from(products)
        .where(and(eq(products.tenantId, request.tenantId), eq(products.id, id)));
      if (!product) return fail(reply, ERROR_CODES.NOT_FOUND, 'Product not found');

      const [groupRows, variantRows] = await Promise.all([
        request.db
          .select()
          .from(productAttributeGroups)
          .where(eq(productAttributeGroups.productId, id))
          .orderBy(productAttributeGroups.sortOrder),
        request.db
          .select()
          .from(productVariants)
          .where(eq(productVariants.productId, id))
          .orderBy(productVariants.sortOrder)
      ]);

      const groupIds = groupRows.map((g) => g.id);
      const valueRows = groupIds.length
        ? await request.db
            .select()
            .from(productAttributeValues)
            .where(inArray(productAttributeValues.groupId, groupIds))
            .orderBy(productAttributeValues.sortOrder)
        : [];

      const attributeGroups = groupRows.map((g) => ({
        ...g,
        values: valueRows.filter((v) => v.groupId === g.id)
      }));

      return {
        data: {
          ...product,
          attribute_groups: attributeGroups,
          variants: variantRows
        }
      };
    }
  );

  fastify.post(
    '/',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        name?: string;
        sku?: string;
        base_price?: string;
        department_id?: string;
        category_id?: string;
        subcategory_id?: string;
        tax_class_id?: string;
        default_unit_id?: string;
        barcode?: string;
        description?: string;
        tags?: string[];
      };

      if (!body?.name) return fail(reply, ERROR_CODES.VALIDATION, 'name is required');

      // Resolve required FKs with sensible defaults sourced from the seeded
      // master defaults (Default department/category, system 'pcs' unit, default
      // tax class).
      const departmentId = body.department_id ?? (await pickDefaultDepartment(request));
      if (!departmentId) {
        return fail(reply, ERROR_CODES.VALIDATION, 'department_id required and no default available');
      }
      const categoryId = body.category_id ?? (await pickDefaultCategory(request, departmentId));
      if (!categoryId) {
        return fail(reply, ERROR_CODES.VALIDATION, 'category_id required and no default available');
      }
      const defaultUnitId = body.default_unit_id ?? (await pickDefaultUnit(request));
      if (!defaultUnitId) {
        return fail(reply, ERROR_CODES.VALIDATION, 'default_unit_id required and no default available');
      }
      const taxClassId = body.tax_class_id ?? (await pickDefaultTaxClass(request));

      const product = {
        id: newId(),
        tenantId: request.tenantId,
        sku: body.sku?.trim() || `P-${Date.now()}`,
        name: body.name,
        barcode: body.barcode,
        description: body.description,
        departmentId,
        categoryId,
        subcategoryId: body.subcategory_id,
        taxClassId,
        defaultUnitId,
        basePrice: parseMoney(body.base_price ?? '0'),
        tags: body.tags ?? []
      };

      const [created] = await request.db.insert(products).values(product).returning();

      await enqueueEvent(request.db, request.tenantId, 'master.product.created', {
        schema_version: 1,
        product_id: created.id,
        name: created.name,
        sku: created.sku
      });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'master.product.write',
        resourceType: 'product',
        resourceId: created.id,
        diff: { after: { name: created.name, sku: created.sku, base_price: created.basePrice } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        base_price?: string;
        status?: string;
        tags?: string[];
        category_id?: string;
        tax_class_id?: string;
      };
      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (body.name !== undefined) set.name = body.name;
      if (body.base_price !== undefined) set.basePrice = parseMoney(body.base_price);
      if (body.status !== undefined) set.status = body.status;
      if (body.tags !== undefined) set.tags = body.tags;
      if (body.category_id !== undefined) set.categoryId = body.category_id;
      if (body.tax_class_id !== undefined) set.taxClassId = body.tax_class_id;

      const [updated] = await request.db
        .update(products)
        .set(set)
        .where(and(eq(products.id, id), eq(products.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Product not found');

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'master.product.write',
        resourceType: 'product',
        resourceId: id,
        diff: { after: body },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: updated };
    }
  );

  fastify.delete(
    '/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [updated] = await request.db
        .update(products)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(products.id, id), eq(products.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Product not found');
      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'master.product.delete',
        resourceType: 'product',
        resourceId: id,
        diff: null,
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return { data: { id, deleted: true } };
    }
  );
}

async function pickDefaultDepartment(request: FastifyRequest): Promise<string | undefined> {
  const [row] = await request.db
    .select({ id: departments.id })
    .from(departments)
    .where(
      and(
        eq(departments.tenantId, request.tenantId),
        isNull(departments.deletedAt),
        eq(departments.name, 'Default')
      )
    )
    .limit(1);
  return row?.id;
}

async function pickDefaultCategory(
  request: FastifyRequest,
  departmentId: string
): Promise<string | undefined> {
  const [row] = await request.db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.tenantId, request.tenantId),
        eq(categories.departmentId, departmentId),
        isNull(categories.deletedAt),
        eq(categories.name, 'Default')
      )
    )
    .limit(1);
  return row?.id;
}

async function pickDefaultUnit(request: FastifyRequest): Promise<string | undefined> {
  // Prefer system 'pcs' since master defaults seed it; tenants can override.
  const [row] = await request.db
    .select({ id: units.id })
    .from(units)
    .where(eq(units.code, 'pcs'))
    .limit(1);
  return row?.id;
}

async function pickDefaultTaxClass(request: FastifyRequest): Promise<string | undefined> {
  const [row] = await request.db
    .select({ id: taxClasses.id })
    .from(taxClasses)
    .where(and(eq(taxClasses.tenantId, request.tenantId), eq(taxClasses.isDefault, true)))
    .limit(1);
  return row?.id;
}
