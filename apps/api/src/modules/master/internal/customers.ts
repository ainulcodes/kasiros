import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, ilike, isNull, or } from 'drizzle-orm';
import { customers } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// Customer master — minimal CRUD with soft-delete. Powers:
//   * e-Faktur NPWP / NAMA / ALAMAT_LENGKAP columns when a customer is
//     attached to a POS transaction
//   * future refund attribution + loyalty surface
//
// NPWP format: digits only after normalization, accept legacy 15-digit and
// post-2024 16-digit (NIK-as-NPWP). Empty/null is fine — not every customer
// is registered.

const normalizeNpwp = (raw?: string | null): string | null => {
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  return digits.length === 0 ? null : digits;
};

const isValidNpwp = (npwp: string) => npwp.length === 15 || npwp.length === 16;

async function audit(request: FastifyRequest, action: string, id: string, after: Record<string, unknown>) {
  await recordAudit(request.db, request.tenantId, {
    actorId: request.user!.sub,
    actorRole: request.user!.rol[0] ?? 'UNKNOWN',
    action,
    resourceType: 'customer',
    resourceId: id,
    diff: { after },
    ip: request.ip,
    userAgent: request.headers['user-agent']
  });
}

export async function registerCustomerRoutes(fastify: FastifyInstance) {
  // GET /v1/master/customers?q=anto&npwp=01...
  fastify.get(
    '/customers',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { q?: string; npwp?: string };
      const filters = [eq(customers.tenantId, request.tenantId), isNull(customers.deletedAt)];
      if (q.q && q.q.trim()) {
        const term = `%${q.q.trim()}%`;
        filters.push(or(ilike(customers.name, term), ilike(customers.code, term))!);
      }
      if (q.npwp) {
        const npwp = normalizeNpwp(q.npwp);
        if (npwp) filters.push(eq(customers.npwp, npwp));
      }
      const list = await request.db
        .select()
        .from(customers)
        .where(and(...filters))
        .limit(200);
      return { data: list };
    }
  );

  fastify.get(
    '/customers/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [row] = await request.db
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, id),
            eq(customers.tenantId, request.tenantId),
            isNull(customers.deletedAt)
          )
        )
        .limit(1);
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'Customer not found');
      return { data: row };
    }
  );

  fastify.post(
    '/customers',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const body = request.body as {
        code?: string; name?: string; npwp?: string; is_pkp?: boolean;
        address?: string; phone?: string; email?: string; notes?: string;
      };
      if (!body?.name?.trim()) {
        return fail(reply, ERROR_CODES.VALIDATION, 'name is required');
      }
      const npwp = normalizeNpwp(body.npwp);
      if (npwp && !isValidNpwp(npwp)) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'npwp must be 15 (legacy) or 16 (NIK-as-NPWP) digits after stripping punctuation');
      }
      if (body.is_pkp && !npwp) {
        return fail(reply, ERROR_CODES.VALIDATION, 'a PKP customer must have an NPWP');
      }

      const [created] = await request.db
        .insert(customers)
        .values({
          tenantId: request.tenantId,
          code: body.code?.trim() || null,
          name: body.name.trim(),
          npwp,
          isPkp: body.is_pkp ?? false,
          address: body.address?.trim() || null,
          phone: body.phone?.trim() || null,
          email: body.email?.trim() || null,
          notes: body.notes?.trim() || null
        })
        .returning();
      await audit(request, 'master.customer.create', created.id, {
        name: created.name, npwp: created.npwp, is_pkp: created.isPkp
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/customers/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as Partial<{
        code: string; name: string; npwp: string; is_pkp: boolean;
        address: string; phone: string; email: string; notes: string; status: string;
      }>;

      const [existing] = await request.db
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, id),
            eq(customers.tenantId, request.tenantId),
            isNull(customers.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Customer not found');

      const npwp = body.npwp !== undefined ? normalizeNpwp(body.npwp) : existing.npwp;
      if (npwp && !isValidNpwp(npwp)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'npwp must be 15 or 16 digits');
      }
      const isPkp = body.is_pkp ?? existing.isPkp;
      if (isPkp && !npwp) {
        return fail(reply, ERROR_CODES.VALIDATION, 'a PKP customer must have an NPWP');
      }

      const [updated] = await request.db
        .update(customers)
        .set({
          code: body.code !== undefined ? (body.code?.trim() || null) : existing.code,
          name: body.name?.trim() ?? existing.name,
          npwp,
          isPkp,
          address: body.address !== undefined ? (body.address?.trim() || null) : existing.address,
          phone: body.phone !== undefined ? (body.phone?.trim() || null) : existing.phone,
          email: body.email !== undefined ? (body.email?.trim() || null) : existing.email,
          notes: body.notes !== undefined ? (body.notes?.trim() || null) : existing.notes,
          status: body.status ?? existing.status,
          updatedAt: new Date()
        })
        .where(eq(customers.id, id))
        .returning();
      await audit(request, 'master.customer.update', id, {
        name: updated.name, npwp: updated.npwp, is_pkp: updated.isPkp
      });
      return { data: updated };
    }
  );

  // Soft delete — DELETE permission is revoked on the table.
  fastify.delete(
    '/customers/:id',
    { preHandler: requirePermission('master.product.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [existing] = await request.db
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, id),
            eq(customers.tenantId, request.tenantId),
            isNull(customers.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Customer not found');
      await request.db
        .update(customers)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(customers.id, id));
      await audit(request, 'master.customer.delete', id, { deleted_at: new Date() });
      return { data: { id, deleted: true } };
    }
  );
}
