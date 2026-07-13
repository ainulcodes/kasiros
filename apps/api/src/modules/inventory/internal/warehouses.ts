import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { warehouses } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// /v1/inventory/warehouses
// `outlet_id` is required; the outlet table itself lands in Sprint 5 (POS Core),
// at which point the FK constraint will be added via expand-contract.
export async function registerWarehouseRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/warehouses',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(warehouses)
        .where(eq(warehouses.tenantId, request.tenantId));
      return { data: list };
    }
  );

  fastify.post(
    '/warehouses',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        outlet_id?: string;
        code?: string;
        name?: string;
        storage_type?: string;
      };
      if (!body?.outlet_id || !body.code || !body.name) {
        return fail(reply, ERROR_CODES.VALIDATION, 'outlet_id, code, and name are required');
      }
      const [created] = await request.db
        .insert(warehouses)
        .values({
          tenantId: request.tenantId,
          outletId: body.outlet_id,
          code: body.code,
          name: body.name,
          storageType: body.storage_type ?? 'ambient'
        })
        .returning();
      await audit(request, 'inventory.warehouse.create', 'warehouse', created.id, {
        code: created.code,
        outlet_id: created.outletId
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/warehouses/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { name?: string; is_active?: boolean; storage_type?: string };
      const [updated] = await request.db
        .update(warehouses)
        .set({
          name: body.name,
          isActive: body.is_active,
          storageType: body.storage_type,
          updatedAt: new Date()
        })
        .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Warehouse not found');
      await audit(request, 'inventory.warehouse.update', 'warehouse', id, body);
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
