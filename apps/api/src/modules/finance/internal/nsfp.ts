import type { FastifyInstance } from 'fastify';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { nsfpAllocations } from '@kasiros/db';
import { requirePermission } from '../../../plugins/permissions.js';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { recordAudit } from '../../../lib/audit.js';

// TECHNICAL_DESIGN §9.9.1 — NSFP (Nomor Seri Faktur Pajak) allocation tracking
// and assignment. The operator gets a range from DJP; we hand them out one at
// a time, in order, on POS commit for transactions with an NPWP customer.

/**
 * Format a 13-digit NSFP into DJP's display form `KKK.SBB-YY.NNNNNNNN`.
 * KKK is fixed at '010' (regular taxable sale) for our scope. Branch / year
 * come from the allocation; sequence from the allocator.
 */
export function formatFakturNumber(branchCode: string, year: number, sequence: number): string {
  const yy = String(year).slice(-2).padStart(2, '0');
  const seq = String(sequence).padStart(8, '0');
  // KKK=010 standard sale (PKP). DJP allows 01..09 for various scenarios; we
  // stay on 01 here. Display form: 010.000-26.00000001
  return `010.${branchCode}-${yy}.${seq}`;
}

/**
 * Assign the next NSFP number from the oldest active range. Atomic: locks the
 * allocation row FOR UPDATE so concurrent POS commits never collide.
 *
 * Returns `null` if no active range has capacity — caller decides whether
 * to fail the transaction or proceed without a faktur number.
 */
export async function assignNextFaktur(
  db: { execute: (query: SQL) => Promise<unknown> },
  tenantId: string
): Promise<{ allocationId: string; fakturNo: string } | null> {
  // Single-statement UPDATE with RETURNING is naturally atomic per-row,
  // and CTE+UPDATE lets us serialize against concurrent claimants safely.
  // We pick the oldest active allocation that still has at least one number
  // left, increment its next_no, and (if that fills it) flip status to
  // 'exhausted' in the same statement.
  type Row = {
    id: string;
    branch_code: string;
    year: number;
    assigned: string;             // numeric → text via ::text
    end_no: string;
    new_next: string;
    became_exhausted: boolean;
  };
  const result = (await db.execute(sql`
    WITH picked AS (
      SELECT id, branch_code, year, next_no, end_no
      FROM nsfp_allocation
      WHERE tenant_id = ${tenantId}
        AND status = 'active'
        AND next_no <= end_no
      ORDER BY allocated_at ASC
      LIMIT 1
      -- FOR UPDATE (no SKIP LOCKED): under contention we want to QUEUE on the
      -- lock so the next caller picks up the incremented next_no, not drop the
      -- request. SKIP LOCKED would return zero rows for a concurrent caller
      -- even if capacity remains.
      FOR UPDATE
    ),
    updated AS (
      UPDATE nsfp_allocation a
      SET next_no = picked.next_no + 1,
          status = CASE WHEN picked.next_no = picked.end_no THEN 'exhausted' ELSE 'active' END,
          exhausted_at = CASE WHEN picked.next_no = picked.end_no THEN now() ELSE NULL END
      FROM picked
      WHERE a.id = picked.id
      RETURNING a.id,
                a.branch_code,
                a.year,
                picked.next_no::text       AS assigned,
                picked.end_no::text        AS end_no,
                a.next_no::text            AS new_next,
                (a.status = 'exhausted')   AS became_exhausted
    )
    SELECT * FROM updated
  `)) as { rows?: Row[] };
  const row = result.rows?.[0];
  if (!row) return null;
  const fakturNo = formatFakturNumber(row.branch_code, row.year, Number(row.assigned));
  return { allocationId: row.id, fakturNo };
}

export async function registerNsfpRoutes(fastify: FastifyInstance) {
  // ── GET /v1/finance/tax/nsfp ────────────────────────────────────────
  fastify.get(
    '/tax/nsfp',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(nsfpAllocations)
        .where(eq(nsfpAllocations.tenantId, request.tenantId))
        .orderBy(desc(nsfpAllocations.allocatedAt));
      return {
        data: list.map((r) => ({
          ...r,
          remaining: Math.max(0, Number(r.endNo) - Number(r.nextNo) + 1),
          capacity: Number(r.endNo) - Number(r.startNo) + 1
        }))
      };
    }
  );

  // ── POST /v1/finance/tax/nsfp — record a range allocated by DJP ─────
  fastify.post(
    '/tax/nsfp',
    { preHandler: requirePermission('finance.config') },
    async (request, reply) => {
      const body = request.body as {
        branch_code?: unknown;
        year?: unknown;
        start_no?: unknown;
        end_no?: unknown;
        notes?: unknown;
      };
      const branchCode = typeof body?.branch_code === 'string' ? body.branch_code.trim() : '';
      const year = Number(body?.year);
      const startNo = Number(body?.start_no);
      const endNo = Number(body?.end_no);

      if (!/^\d{3}$/.test(branchCode)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'branch_code must be 3 digits (e.g. "000")');
      }
      if (!(year >= 2020 && year <= 2100)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'year must be 2020..2100');
      }
      if (!Number.isInteger(startNo) || !Number.isInteger(endNo) || startNo < 1 || endNo < startNo) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'start_no and end_no must be integers with start_no <= end_no');
      }
      if (endNo - startNo + 1 > 1_000_000) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'range too large (max 1,000,000 numbers per allocation)');
      }

      // Refuse overlap with any existing non-revoked range in the same year.
      const overlapResult = await request.db.execute<{ id: string }>(sql`
        SELECT id FROM nsfp_allocation
        WHERE tenant_id = ${request.tenantId}
          AND year = ${year}
          AND branch_code = ${branchCode}
          AND status <> 'revoked'
          AND start_no <= ${endNo}
          AND end_no >= ${startNo}
        LIMIT 1
      `);
      const overlapRows = (overlapResult as { rows?: { id: string }[] }).rows ?? [];
      if (overlapRows.length > 0) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'range overlaps an existing non-revoked allocation');
      }

      const [created] = await request.db
        .insert(nsfpAllocations)
        .values({
          tenantId: request.tenantId,
          branchCode,
          year,
          startNo,
          endNo,
          nextNo: startNo,
          status: 'active',
          notes: typeof body.notes === 'string' ? body.notes : null,
          createdBy: request.user!.sub
        })
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'finance.tax.nsfp.create',
        resourceType: 'nsfp_allocation',
        resourceId: created.id,
        diff: { after: { branchCode, year, startNo, endNo, capacity: endNo - startNo + 1 } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: created });
    }
  );

  // ── PATCH /v1/finance/tax/nsfp/:id/revoke ───────────────────────────
  fastify.patch(
    '/tax/nsfp/:id/revoke',
    { preHandler: requirePermission('finance.config') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [existing] = await request.db
        .select()
        .from(nsfpAllocations)
        .where(
          and(eq(nsfpAllocations.id, id), eq(nsfpAllocations.tenantId, request.tenantId))
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'allocation not found');
      if (existing.status === 'revoked') {
        return fail(reply, ERROR_CODES.VALIDATION, 'allocation is already revoked');
      }

      const [updated] = await request.db
        .update(nsfpAllocations)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(eq(nsfpAllocations.id, id))
        .returning();

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'finance.tax.nsfp.revoke',
        resourceType: 'nsfp_allocation',
        resourceId: id,
        diff: { before: { status: existing.status }, after: { status: 'revoked' } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: updated };
    }
  );

  // ── GET /v1/finance/tax/nsfp/status ─────────────────────────────────
  // Convenience: how many faktur numbers we have left across all active ranges.
  fastify.get(
    '/tax/nsfp/status',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const result = await request.db.execute<{ remaining: string; active_ranges: string }>(sql`
        SELECT
          COALESCE(SUM(end_no - next_no + 1), 0)::text AS remaining,
          COUNT(*)::text AS active_ranges
        FROM nsfp_allocation
        WHERE tenant_id = ${request.tenantId}
          AND status = 'active'
          AND next_no <= end_no
      `);
      const row = (result as { rows?: { remaining: string; active_ranges: string }[] }).rows?.[0]
        ?? { remaining: '0', active_ranges: '0' };
      return {
        data: {
          remaining: Number(row.remaining),
          active_ranges: Number(row.active_ranges)
        }
      };
    }
  );
}
