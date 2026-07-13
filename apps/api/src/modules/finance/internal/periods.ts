import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import {
  chartOfAccounts,
  journals,
  journalLines,
  fiscalPeriods,
  opnameSessions
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { enqueueEvent } from '../../../lib/events.js';

// TECHNICAL_DESIGN §9.7 — Period close.
//
// Closing a period:
//   1. The period must be 'open'.
//   2. No open opname session inside the period (§9.7 #4) — would force-close
//      its variance into a closed period otherwise.
//   3. Compute net income for [startsAt, endsAt) by summing revenue/contra/
//      expense lines from posted, non-closing journals.
//   4. Post a 'closing' journal: one line per non-zero P&L account zeroing it,
//      plus a Laba Ditahan (3-2000) line absorbing the net.
//   5. Flip status='closed', stamp closed_at/by.
//   6. Outbox: finance.period.closed.
//
// After close, manual journal posts to this period are refused with
// PERIOD_CLOSED. Auto-posters route by today's date — today never lands in a
// just-closed past period — so they continue to work for the *current* month.

export async function registerPeriodRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/periods/:id/close',
    { preHandler: requirePermission('finance.period.close') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [period] = await request.db
        .select()
        .from(fiscalPeriods)
        .where(and(eq(fiscalPeriods.id, id), eq(fiscalPeriods.tenantId, request.tenantId)))
        .limit(1);
      if (!period) return fail(reply, ERROR_CODES.NOT_FOUND, 'Period not found');
      if (period.status !== 'open') {
        return fail(reply, ERROR_CODES.VALIDATION, `period is ${period.status}`);
      }

      // Guard: no open opname session within the period.
      const openOpname = await request.db
        .select({ id: opnameSessions.id })
        .from(opnameSessions)
        .where(
          and(
            eq(opnameSessions.tenantId, request.tenantId),
            sql`${opnameSessions.status} IN ('open','counting')`,
            sql`${opnameSessions.openedAt} >= ${period.startsAt}`,
            sql`${opnameSessions.openedAt} <  ${period.endsAt}`
          )
        )
        .limit(1);
      if (openOpname.length > 0) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'an opname session is still open in this period; commit or cancel it first');
      }

      const fromStr = period.startsAt.toISOString().slice(0, 10);
      const toStr = new Date(period.endsAt.getTime() - 1).toISOString().slice(0, 10);

      // Per-account balances for revenue / contra_revenue / expense in the period.
      type AcctBal = { account_id: string; code: string; type: string; balance: string };
      const acctResult = await request.db.execute<AcctBal>(sql`
        SELECT
          a.id   AS account_id,
          a.code,
          a.type,
          SUM(
            CASE WHEN a.normal_balance = 'credit'
                 THEN jl.credit - jl.debit
                 ELSE jl.debit - jl.credit
            END
          )::text AS balance
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.journal_type <> 'closing'
          AND j.date >= ${fromStr}
          AND j.date <= ${toStr}
          AND a.type IN ('revenue', 'expense', 'contra_revenue')
        GROUP BY a.id, a.code, a.type
        HAVING SUM(
          CASE WHEN a.normal_balance = 'credit'
               THEN jl.credit - jl.debit
               ELSE jl.debit - jl.credit
          END
        ) <> 0
      `);
      const acctRows = (acctResult as { rows: AcctBal[] }).rows ?? [];

      // Net income = revenue − contra_revenue − expense (each `balance` above is
      // the *natural* magnitude of the account's activity in the period).
      let revenueNet = 0;
      let contraRevenueNet = 0;
      let expenseNet = 0;
      for (const a of acctRows) {
        const b = Number(a.balance);
        if (a.type === 'revenue') revenueNet += b;
        else if (a.type === 'contra_revenue') contraRevenueNet += b;
        else if (a.type === 'expense') expenseNet += b;
      }
      const netIncome = revenueNet - contraRevenueNet - expenseNet;

      // Find Laba Ditahan (3-2000) — closing target.
      const [retainedEarnings] = await request.db
        .select()
        .from(chartOfAccounts)
        .where(
          and(
            eq(chartOfAccounts.tenantId, request.tenantId),
            eq(chartOfAccounts.code, '3-2000')
          )
        )
        .limit(1);
      if (!retainedEarnings) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'CoA missing 3-2000 Laba Ditahan; cannot close period');
      }

      // Build closing journal lines. For each P&L account: post the OPPOSITE
      // side of its natural balance, magnitude = its period balance.
      let closingJournalId: string | null = null;
      if (acctRows.length > 0) {
        const lines: typeof journalLines.$inferInsert[] = [];
        let totalDebit = 0;
        let totalCredit = 0;
        for (const a of acctRows) {
          const bal = Number(a.balance);
          const line = {
            tenantId: request.tenantId,
            accountId: a.account_id,
            description: `Close ${a.code} for ${period.year}-${String(period.month).padStart(2, '0')}`
          };
          if (a.type === 'revenue') {
            lines.push({ ...line, journalId: '', debit: String(bal), credit: '0' });
            totalDebit += bal;
          } else {
            // contra_revenue + expense are debit-normal: close by crediting.
            lines.push({ ...line, journalId: '', debit: '0', credit: String(bal) });
            totalCredit += bal;
          }
        }

        // Balance with Laba Ditahan.
        if (netIncome > 0) {
          lines.push({
            journalId: '',
            tenantId: request.tenantId,
            accountId: retainedEarnings.id,
            debit: '0',
            credit: String(netIncome),
            description: `Laba periode ${period.year}-${String(period.month).padStart(2, '0')}`
          });
          totalCredit += netIncome;
        } else if (netIncome < 0) {
          const loss = -netIncome;
          lines.push({
            journalId: '',
            tenantId: request.tenantId,
            accountId: retainedEarnings.id,
            debit: String(loss),
            credit: '0',
            description: `Rugi periode ${period.year}-${String(period.month).padStart(2, '0')}`
          });
          totalDebit += loss;
        }

        const dayKey =
          period.year * 10000 + period.month * 100 + 1;
        const [journal] = await request.db
          .insert(journals)
          .values({
            tenantId: request.tenantId,
            periodId: period.id,
            journalType: 'closing',
            sourceType: 'period_close',
            sourceId: period.id,
            referenceNo: `JC-${dayKey}-${newId().slice(-6)}`,
            date: toStr,
            description: `Closing ${period.year}-${String(period.month).padStart(2, '0')}`,
            totalDebit: String(totalDebit),
            totalCredit: String(totalCredit),
            status: 'posted',
            postedAt: new Date(),
            postedBy: request.user!.sub
          })
          .returning();
        closingJournalId = journal.id;
        await request.db
          .insert(journalLines)
          .values(lines.map((l) => ({ ...l, journalId: journal.id })));
      }

      const [updated] = await request.db
        .update(fiscalPeriods)
        .set({
          status: 'closed',
          closedAt: new Date(),
          closedBy: request.user!.sub
        })
        .where(eq(fiscalPeriods.id, period.id))
        .returning();

      await enqueueEvent(request.db, request.tenantId, 'finance.period.closed', {
        schema_version: 1,
        period_id: period.id,
        year: period.year,
        month: period.month,
        closing_journal_id: closingJournalId,
        net_income: String(netIncome)
      });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'finance.period.close',
        resourceType: 'fiscal_period',
        resourceId: period.id,
        diff: {
          after: {
            net_income: netIncome,
            revenue_net: revenueNet,
            contra_revenue_net: contraRevenueNet,
            expense_net: expenseNet,
            closing_journal_id: closingJournalId
          }
        },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return {
        data: {
          ...updated,
          net_income: String(netIncome),
          closing_journal_id: closingJournalId
        }
      };
    }
  );
}
