import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, ilike, isNull, or } from 'drizzle-orm';
import { employees } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { PTKP_TABLE } from './pph21.js';

// Employee CRUD. PTKP status validated against the §9.10 table to keep payroll
// runs from blowing up later.

const normalizeNpwp = (raw?: string | null) => {
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  return digits.length === 0 ? null : digits;
};
const isValidNpwp = (npwp: string) => npwp.length === 15 || npwp.length === 16;
const isValidNik = (nik: string) => /^\d{16}$/.test(nik);
const isValidPtkp = (s: string) => PTKP_TABLE[s] !== undefined;

async function audit(request: FastifyRequest, action: string, id: string, after: Record<string, unknown>) {
  await recordAudit(request.db, request.tenantId, {
    actorId: request.user!.sub,
    actorRole: request.user!.rol[0] ?? 'UNKNOWN',
    action, resourceType: 'employee', resourceId: id, diff: { after },
    ip: request.ip, userAgent: request.headers['user-agent']
  });
}

export async function registerEmployeeRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/employees',
    { preHandler: requirePermission('hr.employee.read') },
    async (request) => {
      const q = request.query as { q?: string; status?: string };
      const filters = [eq(employees.tenantId, request.tenantId), isNull(employees.deletedAt)];
      if (q.q?.trim()) {
        const term = `%${q.q.trim()}%`;
        filters.push(or(ilike(employees.name, term), ilike(employees.code, term))!);
      }
      if (q.status) filters.push(eq(employees.status, q.status));
      const list = await request.db
        .select()
        .from(employees)
        .where(and(...filters))
        .limit(500);
      return { data: list };
    }
  );

  fastify.get(
    '/employees/:id',
    { preHandler: requirePermission('hr.employee.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [row] = await request.db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.id, id),
            eq(employees.tenantId, request.tenantId),
            isNull(employees.deletedAt)
          )
        )
        .limit(1);
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'Employee not found');
      return { data: row };
    }
  );

  fastify.post(
    '/employees',
    { preHandler: requirePermission('hr.employee.write') },
    async (request, reply) => {
      const body = request.body as {
        code?: string; name?: string; nik?: string; npwp?: string;
        ptkp_status?: string; basic_salary?: string;
        bank_name?: string; bank_account_no?: string;
        email?: string; phone?: string;
        joined_at?: string; notes?: string;
      };
      if (!body?.name?.trim()) {
        return fail(reply, ERROR_CODES.VALIDATION, 'name is required');
      }
      const npwp = normalizeNpwp(body.npwp);
      if (npwp && !isValidNpwp(npwp)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'npwp must be 15 or 16 digits');
      }
      if (body.nik && !isValidNik(body.nik)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'nik must be exactly 16 digits');
      }
      const ptkp = body.ptkp_status?.trim() || 'TK/0';
      if (!isValidPtkp(ptkp)) {
        return fail(
          reply,
          ERROR_CODES.VALIDATION,
          `ptkp_status must be one of: ${Object.keys(PTKP_TABLE).join(', ')}`
        );
      }
      const basicSalary = Number(body.basic_salary ?? '0');
      if (basicSalary < 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'basic_salary must be >= 0');
      }

      const [created] = await request.db
        .insert(employees)
        .values({
          tenantId: request.tenantId,
          code: body.code?.trim() || null,
          name: body.name.trim(),
          nik: body.nik?.trim() || null,
          npwp,
          ptkpStatus: ptkp,
          basicSalary: String(basicSalary),
          bankName: body.bank_name?.trim() || null,
          bankAccountNo: body.bank_account_no?.trim() || null,
          email: body.email?.trim() || null,
          phone: body.phone?.trim() || null,
          joinedAt: body.joined_at?.trim() || null,
          notes: body.notes?.trim() || null
        })
        .returning();
      await audit(request, 'hr.employee.create', created.id, {
        name: created.name, ptkp_status: created.ptkpStatus, basic_salary: basicSalary
      });
      return reply.status(201).send({ data: created });
    }
  );

  fastify.patch(
    '/employees/:id',
    { preHandler: requirePermission('hr.employee.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as Partial<{
        code: string; name: string; nik: string; npwp: string;
        ptkp_status: string; basic_salary: string;
        bank_name: string; bank_account_no: string;
        email: string; phone: string;
        joined_at: string; terminated_at: string;
        status: string; notes: string;
      }>;
      const [existing] = await request.db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.id, id),
            eq(employees.tenantId, request.tenantId),
            isNull(employees.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Employee not found');

      const npwp = body.npwp !== undefined ? normalizeNpwp(body.npwp) : existing.npwp;
      if (npwp && !isValidNpwp(npwp)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'npwp must be 15 or 16 digits');
      }
      const ptkp = body.ptkp_status ?? existing.ptkpStatus;
      if (!isValidPtkp(ptkp)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'invalid ptkp_status');
      }
      const basicSalary = body.basic_salary !== undefined
        ? Number(body.basic_salary)
        : Number(existing.basicSalary);

      const [updated] = await request.db
        .update(employees)
        .set({
          code: body.code !== undefined ? (body.code?.trim() || null) : existing.code,
          name: body.name?.trim() ?? existing.name,
          nik: body.nik !== undefined ? (body.nik?.trim() || null) : existing.nik,
          npwp,
          ptkpStatus: ptkp,
          basicSalary: String(basicSalary),
          bankName: body.bank_name !== undefined ? (body.bank_name?.trim() || null) : existing.bankName,
          bankAccountNo: body.bank_account_no !== undefined ? (body.bank_account_no?.trim() || null) : existing.bankAccountNo,
          email: body.email !== undefined ? (body.email?.trim() || null) : existing.email,
          phone: body.phone !== undefined ? (body.phone?.trim() || null) : existing.phone,
          joinedAt: body.joined_at !== undefined ? (body.joined_at?.trim() || null) : existing.joinedAt,
          terminatedAt: body.terminated_at !== undefined ? (body.terminated_at?.trim() || null) : existing.terminatedAt,
          status: body.status ?? existing.status,
          notes: body.notes !== undefined ? (body.notes?.trim() || null) : existing.notes,
          updatedAt: new Date()
        })
        .where(eq(employees.id, id))
        .returning();
      await audit(request, 'hr.employee.update', id, {
        name: updated.name, ptkp_status: updated.ptkpStatus, basic_salary: basicSalary
      });
      return { data: updated };
    }
  );

  fastify.delete(
    '/employees/:id',
    { preHandler: requirePermission('hr.employee.write') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [existing] = await request.db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.id, id),
            eq(employees.tenantId, request.tenantId),
            isNull(employees.deletedAt)
          )
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'Employee not found');
      await request.db
        .update(employees)
        .set({ deletedAt: new Date(), updatedAt: new Date(), status: 'inactive' })
        .where(eq(employees.id, id));
      await audit(request, 'hr.employee.delete', id, { deleted_at: new Date() });
      return { data: { id, deleted: true } };
    }
  );

  // Tiny helper for the UI — surfaces the canonical PTKP table.
  fastify.get(
    '/ptkp-statuses',
    { preHandler: requirePermission('hr.employee.read') },
    async () => ({ data: Object.entries(PTKP_TABLE).map(([code, ptkp]) => ({ code, ptkp })) })
  );
}
