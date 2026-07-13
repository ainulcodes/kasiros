import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { chartOfAccounts, journals, journalLines } from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';

// POST /v1/finance/journals/manual — operator-entered double-entry journal.
//
// Rules:
//   1. ≥ 2 lines.
//   2. Each line has exactly one of debit/credit > 0 (the other is 0).
//   3. Σ debit = Σ credit, within 0.01 IDR.
//   4. Every account_id must belong to the tenant, be active, and postable.
//   5. The target fiscal period must be open. Closed-period posts are refused.
//
// This is the *only* path that creates a 'manual'-type journal; auto-journals
// from the commit / GRN / refund / void / opname pipelines do not go through
// this endpoint.

type LineInput = {
  account_id?: string;
  debit?: string;
  credit?: string;
  outlet_id?: string;
  description?: string;
};

export async function registerManualJournalRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/journals/manual',
    { preHandler: requirePermission('finance.journal.manual_post') },
    async (request, reply) => {
      const body = request.body as {
        date?: string;
        description?: string;
        reference_no?: string;
        lines?: LineInput[];
      };
      if (!body?.lines || body.lines.length < 2) {
        return fail(reply, ERROR_CODES.VALIDATION, 'at least 2 lines are required');
      }

      let totalDebit = 0;
      let totalCredit = 0;
      for (const l of body.lines) {
        if (!l.account_id) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line needs account_id');
        }
        const d = Number(l.debit ?? '0');
        const c = Number(l.credit ?? '0');
        if (d < 0 || c < 0) {
          return fail(reply, ERROR_CODES.VALIDATION, 'debit/credit must be non-negative');
        }
        if ((d > 0 && c > 0) || (d === 0 && c === 0)) {
          return fail(reply, ERROR_CODES.VALIDATION, 'each line must have exactly one of debit/credit > 0');
        }
        totalDebit += d;
        totalCredit += c;
      }
      if (Math.abs(totalDebit - totalCredit) > 0.01) {
        return fail(reply, ERROR_CODES.VALIDATION, 'journal is unbalanced', {
          total_debit: totalDebit,
          total_credit: totalCredit
        });
      }

      // Validate accounts are tenant-owned + postable.
      const accountIds = Array.from(new Set(body.lines.map((l) => l.account_id!)));
      const coaRows = await request.db
        .select()
        .from(chartOfAccounts)
        .where(eq(chartOfAccounts.tenantId, request.tenantId));
      const byId = new Map(coaRows.map((a) => [a.id, a]));
      for (const id of accountIds) {
        const a = byId.get(id);
        if (!a) {
          return fail(reply, ERROR_CODES.VALIDATION, `unknown account: ${id}`);
        }
        if (!a.isPostable || !a.isActive) {
          return fail(reply, ERROR_CODES.VALIDATION, `account ${a.code} is not postable`);
        }
      }

      // Resolve target period (from `date` if provided, else today) + guard.
      const today = new Date();
      const dateStr =
        body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
          ? body.date
          : today.toISOString().slice(0, 10);
      const when = new Date(`${dateStr}T00:00:00Z`);
      const period = await getOrCreateFiscalPeriod(request.db, request.tenantId, when);
      if (isPeriodClosed(period)) {
        return fail(reply, ERROR_CODES.PERIOD_CLOSED, `fiscal period ${period.year}-${period.month} is closed`);
      }

      const dayKey =
        when.getUTCFullYear() * 10000 +
        (when.getUTCMonth() + 1) * 100 +
        when.getUTCDate();
      const [journal] = await request.db
        .insert(journals)
        .values({
          tenantId: request.tenantId,
          periodId: period.id,
          journalType: 'manual',
          sourceType: 'manual',
          sourceId: null,
          referenceNo: body.reference_no ?? `JM-${dayKey}-${newId().slice(-6)}`,
          date: dateStr,
          description: body.description,
          totalDebit: String(totalDebit),
          totalCredit: String(totalCredit),
          status: 'posted',
          postedAt: new Date(),
          postedBy: request.user!.sub
        })
        .returning();

      await request.db.insert(journalLines).values(
        body.lines.map((l) => ({
          journalId: journal.id,
          tenantId: request.tenantId,
          accountId: l.account_id!,
          outletId: l.outlet_id,
          debit: String(Number(l.debit ?? '0')),
          credit: String(Number(l.credit ?? '0')),
          description: l.description
        }))
      );

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'finance.journal.manual_post',
        resourceType: 'journal',
        resourceId: journal.id,
        diff: {
          after: {
            total_debit: totalDebit,
            total_credit: totalCredit,
            lines: body.lines.length,
            date: dateStr
          }
        },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      const lines = await request.db
        .select()
        .from(journalLines)
        .where(eq(journalLines.journalId, journal.id));
      return reply.status(201).send({ data: { ...journal, lines } });
    }
  );

  // Tiny "is the period for this date currently open?" helper for UI gating —
  // saves the UI a separate periods lookup when composing the manual-post form.
  fastify.get(
    '/period-for-date',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { date?: string };
      const today = new Date();
      const dateStr =
        q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date)
          ? q.date
          : today.toISOString().slice(0, 10);
      const when = new Date(`${dateStr}T00:00:00Z`);
      const period = await getOrCreateFiscalPeriod(request.db, request.tenantId, when);
      return { data: period };
    }
  );
}
