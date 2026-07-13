import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { departments, categories, subcategories } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// Hierarchy CRUD: department → category → subcategory.
// All three follow the same shape (RLS keeps cross-tenant isolation).

export async function registerHierarchyRoutes(fastify: FastifyInstance) {
  // ── Departments ──────────────────────────────────────────────────────────
  fastify.get(
    '/departments',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(departments)
        .where(and(eq(departments.tenantId, request.tenantId), isNull(departments.deletedAt)));
      return { data: list };
    }
  );

  fastify.post(
    '/departments',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as { name?: string; sort_order?: number };
      if (!body?.name) return fail(reply, ERROR_CODES.VALIDATION, 'name is required');
      const [created] = await request.db
        .insert(departments)
        .values({ tenantId: request.tenantId, name: body.name, sortOrder: body.sort_order ?? 0 })
        .returning();
      await audit(request, 'master.department.create', 'department', created.id, { name: created.name });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/departments/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { name?: string; sort_order?: number; is_active?: boolean };
      const [updated] = await request.db
        .update(departments)
        .set({
          name: body.name,
          sortOrder: body.sort_order,
          isActive: body.is_active,
          updatedAt: new Date()
        })
        .where(and(eq(departments.id, id), eq(departments.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Department not found');
      await audit(request, 'master.department.update', 'department', id, body);
      return { data: updated };
    }
  );

  fastify.delete(
    '/departments/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [updated] = await request.db
        .update(departments)
        .set({ deletedAt: new Date() })
        .where(and(eq(departments.id, id), eq(departments.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Department not found');
      await audit(request, 'master.department.delete', 'department', id, null);
      return { data: { id, deleted: true } };
    }
  );

  // ── Categories ───────────────────────────────────────────────────────────
  fastify.get(
    '/categories',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { department_id?: string };
      const filters = [eq(categories.tenantId, request.tenantId), isNull(categories.deletedAt)];
      if (q.department_id) filters.push(eq(categories.departmentId, q.department_id));
      const list = await request.db.select().from(categories).where(and(...filters));
      return { data: list };
    }
  );

  fastify.post(
    '/categories',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as { department_id?: string; name?: string; sort_order?: number };
      if (!body?.department_id || !body.name) {
        return fail(reply, ERROR_CODES.VALIDATION, 'department_id and name are required');
      }
      const [created] = await request.db
        .insert(categories)
        .values({
          tenantId: request.tenantId,
          departmentId: body.department_id,
          name: body.name,
          sortOrder: body.sort_order ?? 0
        })
        .returning();
      await audit(request, 'master.category.create', 'category', created.id, { name: created.name });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.delete(
    '/categories/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [updated] = await request.db
        .update(categories)
        .set({ deletedAt: new Date() })
        .where(and(eq(categories.id, id), eq(categories.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Category not found');
      await audit(request, 'master.category.delete', 'category', id, null);
      return { data: { id, deleted: true } };
    }
  );

  // ── Subcategories ────────────────────────────────────────────────────────
  fastify.get(
    '/subcategories',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { category_id?: string };
      const filters = [eq(subcategories.tenantId, request.tenantId), isNull(subcategories.deletedAt)];
      if (q.category_id) filters.push(eq(subcategories.categoryId, q.category_id));
      const list = await request.db.select().from(subcategories).where(and(...filters));
      return { data: list };
    }
  );

  fastify.post(
    '/subcategories',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as { category_id?: string; name?: string; sort_order?: number };
      if (!body?.category_id || !body.name) {
        return fail(reply, ERROR_CODES.VALIDATION, 'category_id and name are required');
      }
      const [created] = await request.db
        .insert(subcategories)
        .values({
          tenantId: request.tenantId,
          categoryId: body.category_id,
          name: body.name,
          sortOrder: body.sort_order ?? 0
        })
        .returning();
      await audit(request, 'master.subcategory.create', 'subcategory', created.id, {
        name: created.name
      });
      return reply.status(201).send({ data: created });
    }
  );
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
