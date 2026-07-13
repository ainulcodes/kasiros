import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { outlets } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

export async function registerOutletRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/outlets',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(outlets)
        .where(and(eq(outlets.tenantId, request.tenantId), isNull(outlets.deletedAt)));
      return { data: list };
    }
  );

  fastify.post(
    '/outlets',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        code?: string;
        name?: string;
        timezone?: string;
        default_tax_rate?: string;
        currency?: string;
      };
      if (!body?.code || !body.name) {
        return fail(reply, ERROR_CODES.VALIDATION, 'code and name are required');
      }
      const [created] = await request.db
        .insert(outlets)
        .values({
          tenantId: request.tenantId,
          code: body.code,
          name: body.name,
          timezone: body.timezone,
          defaultTaxRate: body.default_tax_rate ?? '11.00',
          currency: body.currency ?? 'IDR'
        })
        .returning();
      await audit(request, 'pos.outlet.create', 'outlet', created.id, {
        code: created.code,
        name: created.name
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/outlets/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        default_tax_rate?: string;
        service_charge_pct?: string;
        rounding_strategy?: string;
        status?: string;
      };
      const [updated] = await request.db
        .update(outlets)
        .set({
          name: body.name,
          defaultTaxRate: body.default_tax_rate,
          serviceChargePct: body.service_charge_pct,
          roundingStrategy: body.rounding_strategy,
          status: body.status,
          updatedAt: new Date()
        })
        .where(and(eq(outlets.id, id), eq(outlets.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Outlet not found');
      await audit(request, 'pos.outlet.update', 'outlet', id, body);
      return { data: updated };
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
