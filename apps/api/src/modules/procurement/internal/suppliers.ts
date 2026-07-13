import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, ilike, isNull, or } from 'drizzle-orm';
import { suppliers } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// Supplier master. Distinct from `customer` (we buy from suppliers, we sell to
// customers) even though both carry an NPWP.

const normalizeNpwp = (raw?: string | null): string | null => {
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  return digits.length === 0 ? null : digits;
};
const isValidNpwp = (npwp: string) => npwp.length === 15 || npwp.length === 16;

async function audit(
  request: FastifyRequest,
  action: string,
  id: string,
  after: Record<string, unknown>
) {
  await recordAudit(request.db, request.tenantId, {
    actorId: request.user!.sub,
    actorRole: request.user!.rol[0] ?? 'UNKNOWN',
    action,
    resourceType: 'supplier',
    resourceId: id,
    diff: { after },
    ip: request.ip,
    userAgent: request.headers['user-agent']
  });
}

export async function registerSupplierRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/suppliers',
    { preHandler: requirePermission('master.product.read') },
    async (request) => {
      const q = request.query as { q?: string; npwp?: string };
      const filters = [eq(suppliers.tenantId, request.tenantId), isNull(suppliers.deletedAt)];
      if (q.q?.trim()) {
        const term = `%${q.q.trim()}%`;
        filters.push(or(ilike(suppliers.name, term), ilike(suppliers.code, term))!);
      }
      if (q.npwp) {
        const npwp = normalizeNpwp(q.npwp);
        if (npwp) filters.push(eq(suppliers.npwp, npwp));
      }
      const list = await request.db
        .select()
        .from(suppliers)
        .where(and(...filters))
        .limit(200);
      return { data: list };
    }
  );

  fastify.get(
    '/suppliers/:id',
    { preHandler: requirePermission('master.product.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [row] = await request.db
        .select()
        .from(suppliers)
        .where(
          and(
            eq(suppliers.id, id),
            eq(suppliers.tenantId, request.tenantId),
            isNull(suppliers.deletedAt)
          )
        )
        .limit(1);
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'Supplier not found');
      return { data: row };
    }
  );

  fastify.post(
    '/suppliers',
    { preHandler: requirePermission('procurement.supplier.write') },
    async (request, reply) => {
      const body = request.body as {
        code?: string; name?: string; npwp?: string; is_pkp?: boolean;
        address?: string; contact_name?: string; phone?: string; email?: string;
        payment_terms_days?: number; default_currency?: string; notes?: string;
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
        return fail(reply, ERROR_CODES.VALIDATION, 'a PKP supplier must have an NPWP');
      }
      const paymentTermsDays = Number(body.payment_terms_days ?? 0);
      if (paymentTermsDays < 0 || paymentTermsDays > 365) {
        return fail(reply, ERROR_CODES.VALIDATION, 'payment_terms_days must be 0..365');
      }

      const [created] = await request.db
        .insert(suppliers)
        .values({
          tenantId: request.tenantId,
          code: body.code?.trim() || null,
          name: body.name.trim(),
          npwp,
          isPkp: body.is_pkp ?? false,
          address: body.address?.trim() || null,
          contactName: body.contact_name?.trim() || null,
          phone: body.phone?.trim() || null,
          email: body.email?.trim() || null,
          paymentTermsDays,
          defaultCurrency: body.default_currency?.trim() || 'IDR',
          notes: body.notes?.trim() || null
        })
        .returning();
      await audit(request, 'procurement.supplier.create', created.id, {
        name: created.name, npwp: created.npwp, payment_terms_days: created.paymentTermsDays
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/suppliers/:id',
    { preHandler: requirePermission('procurement.supplier.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as Partial<{
        code: string; name: string; npwp: string; is_pkp: boolean;
        address: string; contact_name: string; phone: string; email: string;
        payment_terms_days: number; default_currency: string; notes: string; status: string;
      }>;

      const [existing] = await request.db
        .select()
        .from(suppliers)
        .where(
          and(
            eq(suppliers.id, id),
            eq(suppliers.tenantId, request.tenantId),
            isNull(suppliers.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Supplier not found');

      const npwp = body.npwp !== undefined ? normalizeNpwp(body.npwp) : existing.npwp;
      if (npwp && !isValidNpwp(npwp)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'npwp must be 15 or 16 digits');
      }
      const isPkp = body.is_pkp ?? existing.isPkp;
      if (isPkp && !npwp) {
        return fail(reply, ERROR_CODES.VALIDATION, 'a PKP supplier must have an NPWP');
      }

      const [updated] = await request.db
        .update(suppliers)
        .set({
          code: body.code !== undefined ? (body.code?.trim() || null) : existing.code,
          name: body.name?.trim() ?? existing.name,
          npwp,
          isPkp,
          address: body.address !== undefined ? (body.address?.trim() || null) : existing.address,
          contactName:
            body.contact_name !== undefined ? (body.contact_name?.trim() || null) : existing.contactName,
          phone: body.phone !== undefined ? (body.phone?.trim() || null) : existing.phone,
          email: body.email !== undefined ? (body.email?.trim() || null) : existing.email,
          paymentTermsDays: body.payment_terms_days ?? existing.paymentTermsDays,
          defaultCurrency: body.default_currency?.trim() ?? existing.defaultCurrency,
          notes: body.notes !== undefined ? (body.notes?.trim() || null) : existing.notes,
          status: body.status ?? existing.status,
          updatedAt: new Date()
        })
        .where(eq(suppliers.id, id))
        .returning();
      await audit(request, 'procurement.supplier.update', id, {
        name: updated.name, npwp: updated.npwp, payment_terms_days: updated.paymentTermsDays
      });
      return { data: updated };
    }
  );

  fastify.delete(
    '/suppliers/:id',
    { preHandler: requirePermission('procurement.supplier.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [existing] = await request.db
        .select()
        .from(suppliers)
        .where(
          and(
            eq(suppliers.id, id),
            eq(suppliers.tenantId, request.tenantId),
            isNull(suppliers.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Supplier not found');
      await request.db
        .update(suppliers)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(suppliers.id, id));
      await audit(request, 'procurement.supplier.delete', id, { deleted_at: new Date() });
      return { data: { id, deleted: true } };
    }
  );
}
