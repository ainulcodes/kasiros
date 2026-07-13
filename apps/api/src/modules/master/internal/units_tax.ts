import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, or } from 'drizzle-orm';
import { units, taxClasses } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// Units & tax classes. System-preset units (`tenant_id IS NULL`) are visible to
// every tenant; tenant-defined units coexist alongside.

export async function registerUnitTaxRoutes(fastify: FastifyInstance) {
  // ── Units ────────────────────────────────────────────────────────────────
  fastify.get(
    '/units',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(units)
        .where(or(isNull(units.tenantId), eq(units.tenantId, request.tenantId)));
      return { data: list };
    }
  );

  fastify.post(
    '/units',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as { code?: string; name?: string; base_unit?: string; base_factor?: string };
      if (!body?.code || !body.name) {
        return fail(reply, ERROR_CODES.VALIDATION, 'code and name are required');
      }
      const [created] = await request.db
        .insert(units)
        .values({
          id: `UNIT_${request.tenantId}_${body.code.toUpperCase()}`,
          tenantId: request.tenantId,
          code: body.code,
          name: body.name,
          baseUnit: body.base_unit,
          baseFactor: body.base_factor ?? null,
          isSystem: false
        })
        .returning();
      await auditChange(request, 'master.unit.create', 'unit', created.id, { code: body.code });
      return reply.status(201).send({ data: created });
    }
  );

  // ── Tax classes ──────────────────────────────────────────────────────────
  fastify.get(
    '/tax-classes',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(taxClasses)
        .where(eq(taxClasses.tenantId, request.tenantId));
      return { data: list };
    }
  );

  fastify.post(
    '/tax-classes',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        name?: string;
        rate?: string;
        is_inclusive?: boolean;
        is_default?: boolean;
      };
      if (!body?.name || body.rate === undefined) {
        return fail(reply, ERROR_CODES.VALIDATION, 'name and rate are required');
      }

      // Only one row may be is_default per tenant.
      if (body.is_default) {
        await request.db
          .update(taxClasses)
          .set({ isDefault: false })
          .where(and(eq(taxClasses.tenantId, request.tenantId), eq(taxClasses.isDefault, true)));
      }

      const [created] = await request.db
        .insert(taxClasses)
        .values({
          tenantId: request.tenantId,
          name: body.name,
          rate: body.rate,
          isInclusive: body.is_inclusive ?? true,
          isDefault: body.is_default ?? false
        })
        .returning();
      await auditChange(request, 'master.tax_class.create', 'tax_class', created.id, {
        name: created.name,
        rate: created.rate
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/tax-classes/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        rate?: string;
        is_inclusive?: boolean;
        is_default?: boolean;
      };
      if (body.is_default) {
        await request.db
          .update(taxClasses)
          .set({ isDefault: false })
          .where(and(eq(taxClasses.tenantId, request.tenantId), eq(taxClasses.isDefault, true)));
      }
      const [updated] = await request.db
        .update(taxClasses)
        .set({
          name: body.name,
          rate: body.rate,
          isInclusive: body.is_inclusive,
          isDefault: body.is_default,
          updatedAt: new Date()
        })
        .where(and(eq(taxClasses.id, id), eq(taxClasses.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Tax class not found');
      await auditChange(request, 'master.tax_class.update', 'tax_class', id, body);
      return { data: updated };
    }
  );
}

async function auditChange(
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
