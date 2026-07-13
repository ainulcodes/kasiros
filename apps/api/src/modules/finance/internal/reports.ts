import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { requirePermission } from '../../../plugins/permissions.js';

// TECHNICAL_DESIGN §9.8 — financial statement generation.
//
// Three read-only reports computed from journal_line. The same balance
// expression is used across all three:
//
//   debit-normal accounts → balance = debit − credit
//   credit-normal accounts → balance = credit − debit
//
// Trial balance lists all postable accounts up to as_of.
// P&L groups revenue / contra_revenue / expense between [from, to].
// Balance sheet sums asset / liability / equity / contra_asset as of as_of,
// plus the current period's net income folded into equity. The §9.8.2
// invariant — assets = liabilities + equity + net income — is asserted by
// the response (see `imbalance`).

type Row<T> = { rows: T[] };

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export async function registerFinanceReportRoutes(fastify: FastifyInstance) {
  // ── Trial balance ────────────────────────────────────────────────────
  fastify.get(
    '/reports/trial-balance',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { as_of?: string; outlet_id?: string };
      const asOf = q.as_of && /^\d{4}-\d{2}-\d{2}$/.test(q.as_of) ? q.as_of : isoDate(new Date());
      const outletFilter = q.outlet_id ? sql` AND jl.outlet_id = ${q.outlet_id}` : sql``;

      const result = await request.db.execute<{
        code: string; name: string; type: string; normal_balance: string;
        debit: string; credit: string;
      }>(sql`
        SELECT
          a.code, a.name, a.type, a.normal_balance,
          COALESCE(SUM(jl.debit), 0)::text  AS debit,
          COALESCE(SUM(jl.credit), 0)::text AS credit
        FROM chart_of_account a
        LEFT JOIN journal_line jl ON jl.account_id = a.id
        LEFT JOIN journal j ON j.id = jl.journal_id AND j.status = 'posted'
          AND j.date <= ${asOf}
          ${outletFilter}
        WHERE a.tenant_id = ${request.tenantId}
        GROUP BY a.code, a.name, a.type, a.normal_balance
        ORDER BY a.code
      `);

      const rows = (result as Row<{
        code: string; name: string; type: string; normal_balance: string;
        debit: string; credit: string;
      }>).rows ?? [];

      let totalDebit = 0;
      let totalCredit = 0;
      const accounts = rows.map((r) => {
        const debit = Number(r.debit);
        const credit = Number(r.credit);
        totalDebit += debit;
        totalCredit += credit;
        const balance = r.normal_balance === 'credit' ? credit - debit : debit - credit;
        return {
          code: r.code,
          name: r.name,
          type: r.type,
          normalBalance: r.normal_balance,
          debit: String(debit),
          credit: String(credit),
          balance: String(balance)
        };
      });

      return {
        data: {
          as_of: asOf,
          outlet_id: q.outlet_id ?? null,
          accounts,
          total_debit: String(totalDebit),
          total_credit: String(totalCredit),
          imbalance: String(totalDebit - totalCredit) // expect 0 if every journal balanced
        }
      };
    }
  );

  // ── P&L (Income Statement) ───────────────────────────────────────────
  fastify.get(
    '/reports/income-statement',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { from?: string; to?: string; outlet_id?: string };
      const today = isoDate(new Date());
      const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : today.slice(0, 7) + '-01';
      const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : today;
      const outletFilter = q.outlet_id ? sql` AND jl.outlet_id = ${q.outlet_id}` : sql``;

      const result = await request.db.execute<{
        code: string; name: string; type: string; normal_balance: string; net: string;
      }>(sql`
        SELECT
          a.code, a.name, a.type, a.normal_balance,
          SUM(
            CASE WHEN a.normal_balance = 'credit'
                 THEN jl.credit - jl.debit
                 ELSE jl.debit - jl.credit
            END
          )::text AS net
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.date >= ${from}
          AND j.date <= ${to}
          AND a.type IN ('revenue', 'expense', 'contra_revenue')
          ${outletFilter}
        GROUP BY a.code, a.name, a.type, a.normal_balance
        ORDER BY a.code
      `);

      const rows = (result as Row<{
        code: string; name: string; type: string; normal_balance: string; net: string;
      }>).rows ?? [];

      const accounts = rows.map((r) => ({
        code: r.code,
        name: r.name,
        type: r.type,
        net: String(Number(r.net))
      }));

      const sumBy = (type: string) =>
        accounts.filter((a) => a.type === type).reduce((s, a) => s + Number(a.net), 0);
      // contra_revenue normal_balance = 'debit', so its `net` is positive when
      // discounts/refunds were taken; we subtract that from gross revenue.
      const grossRevenue = sumBy('revenue');
      const contraRevenue = sumBy('contra_revenue');
      const netRevenue = grossRevenue - contraRevenue;
      const totalExpense = sumBy('expense');
      const netIncome = netRevenue - totalExpense;

      return {
        data: {
          from, to,
          outlet_id: q.outlet_id ?? null,
          accounts,
          gross_revenue: String(grossRevenue),
          contra_revenue: String(contraRevenue),
          net_revenue: String(netRevenue),
          total_expense: String(totalExpense),
          net_income: String(netIncome)
        }
      };
    }
  );

  // ── Balance Sheet (Neraca) ───────────────────────────────────────────
  // Returns balances as of `as_of` for asset / liability / equity. Net income
  // for the *current* period is folded into equity (until period close moves
  // it into Laba Ditahan). The invariant `assets = liabilities + equity +
  // net_income` should hold to within a cent in any valid book.
  fastify.get(
    '/reports/balance-sheet',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { as_of?: string; outlet_id?: string };
      const asOf = q.as_of && /^\d{4}-\d{2}-\d{2}$/.test(q.as_of) ? q.as_of : isoDate(new Date());
      const outletFilter = q.outlet_id ? sql` AND jl.outlet_id = ${q.outlet_id}` : sql``;

      const result = await request.db.execute<{
        code: string; name: string; type: string; normal_balance: string; balance: string;
      }>(sql`
        SELECT
          a.code, a.name, a.type, a.normal_balance,
          SUM(
            CASE WHEN a.normal_balance = 'debit'
                 THEN jl.debit - jl.credit
                 ELSE jl.credit - jl.debit
            END
          )::text AS balance
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.date <= ${asOf}
          AND a.type IN ('asset', 'liability', 'equity', 'contra_asset')
          ${outletFilter}
        GROUP BY a.code, a.name, a.type, a.normal_balance
        ORDER BY a.code
      `);

      const rows = (result as Row<{
        code: string; name: string; type: string; normal_balance: string; balance: string;
      }>).rows ?? [];

      // P&L of all-time-to-as_of folded as "earnings not yet closed".
      const plResult = await request.db.execute<{ net: string }>(sql`
        SELECT
          COALESCE(SUM(
            CASE WHEN a.normal_balance = 'credit'
                 THEN jl.credit - jl.debit
                 ELSE jl.debit - jl.credit
            END
          ), 0)::text AS net
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.date <= ${asOf}
          AND a.type IN ('revenue', 'expense', 'contra_revenue')
          AND j.journal_type <> 'closing'
          ${outletFilter}
      `);
      const plRows = (plResult as Row<{ net: string }>).rows ?? [];
      // For revenue (credit-normal) the SUM above gives net income with the
      // correct sign — expense lines subtract from it because expense.debit −
      // expense.credit yields a *positive* number when an expense is incurred,
      // but the WHEN-clause inverts: for expense (debit-normal) we compute
      // debit − credit which is positive when there's expense; that should
      // SUBTRACT from net income. The unified SUM treats both as "natural
      // increases" of their account type. So we need to subtract expense net.
      // Simpler: compute revenue − expense separately.
      const revResult = await request.db.execute<{ net: string }>(sql`
        SELECT COALESCE(SUM(jl.credit - jl.debit), 0)::text AS net
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.date <= ${asOf}
          AND a.type IN ('revenue', 'contra_revenue')
          AND j.journal_type <> 'closing'
          ${outletFilter}
      `);
      const expResult = await request.db.execute<{ net: string }>(sql`
        SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text AS net
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.date <= ${asOf}
          AND a.type = 'expense'
          AND j.journal_type <> 'closing'
          ${outletFilter}
      `);
      void plRows; // (kept above as a sanity probe; the split queries below are authoritative)
      const revenueNet = Number((revResult as Row<{ net: string }>).rows?.[0]?.net ?? 0);
      const expenseNet = Number((expResult as Row<{ net: string }>).rows?.[0]?.net ?? 0);
      const unclosedEarnings = revenueNet - expenseNet;

      const accounts = rows.map((r) => ({
        code: r.code,
        name: r.name,
        type: r.type,
        balance: String(Number(r.balance))
      }));
      const sumBy = (type: string) =>
        accounts.filter((a) => a.type === type).reduce((s, a) => s + Number(a.balance), 0);
      const totalAssets = sumBy('asset') - sumBy('contra_asset');
      const totalLiabilities = sumBy('liability');
      const totalEquity = sumBy('equity');

      return {
        data: {
          as_of: asOf,
          outlet_id: q.outlet_id ?? null,
          accounts,
          total_assets: String(totalAssets),
          total_liabilities: String(totalLiabilities),
          total_equity: String(totalEquity),
          unclosed_earnings: String(unclosedEarnings),
          // assets = liabilities + equity + unclosed_earnings (within rounding)
          imbalance: String(totalAssets - (totalLiabilities + totalEquity + unclosedEarnings))
        }
      };
    }
  );
}
