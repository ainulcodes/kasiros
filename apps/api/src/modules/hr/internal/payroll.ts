import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import {
  employees,
  bpjsRates,
  payrollPeriods,
  payrollRuns,
  payrollRunLines,
  chartOfAccounts,
  journals,
  journalLines
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { getOrCreateFiscalPeriod, isPeriodClosed } from '../../../lib/period.js';
import { computePph21 } from './pph21.js';
import { computeBpjs, type BpjsRate } from './bpjs.js';

// Payroll period + run lifecycle. A run is a single atomic operation:
//   1. Snapshot every active employee.
//   2. Compute PPh 21 + BPJS for each.
//   3. Persist the run + per-employee lines.
//   4. Post ONE balanced journal:
//        Dr 6-1000 Gaji & Tunjangan = total_gross + total_employer_bpjs
//            Cr 2-1200 Hutang PPh 21    = total_pph21
//            Cr 2-1400 Hutang BPJS      = total_employer_bpjs + total_employee_bpjs
//            Cr 1-1000 Kas              = total_net_take_home
//   5. Flip the payroll_period status to 'run'.
//
// Re-running a period is refused — would need a reversal flow we haven't built.

export async function registerPayrollRoutes(fastify: FastifyInstance) {
  // ── Period CRUD ─────────────────────────────────────────────────────
  fastify.get(
    '/payroll/periods',
    { preHandler: requirePermission('hr.payroll.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(payrollPeriods)
        .where(eq(payrollPeriods.tenantId, request.tenantId))
        .orderBy(desc(payrollPeriods.year), desc(payrollPeriods.month));
      return { data: list };
    }
  );

  fastify.post(
    '/payroll/periods',
    { preHandler: requirePermission('hr.payroll.run') },
    async (request, reply) => {
      const body = request.body as { year?: number; month?: number };
      const year = Number(body?.year);
      const month = Number(body?.month);
      if (!(year >= 2024 && year <= 2100) || !(month >= 1 && month <= 12)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'year (>= 2024) and month (1..12) are required');
      }
      const [existing] = await request.db
        .select()
        .from(payrollPeriods)
        .where(
          and(
            eq(payrollPeriods.tenantId, request.tenantId),
            eq(payrollPeriods.year, year),
            eq(payrollPeriods.month, month)
          )
        )
        .limit(1);
      if (existing) return { data: existing };

      const [created] = await request.db
        .insert(payrollPeriods)
        .values({ tenantId: request.tenantId, year, month })
        .returning();
      return reply.status(201).send({ data: created });
    }
  );

  // ── Run a period ────────────────────────────────────────────────────
  fastify.post(
    '/payroll/periods/:id/run',
    { preHandler: requirePermission('hr.payroll.run') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [period] = await request.db
        .select()
        .from(payrollPeriods)
        .where(
          and(eq(payrollPeriods.id, id), eq(payrollPeriods.tenantId, request.tenantId))
        )
        .limit(1);
      if (!period) return fail(reply, ERROR_CODES.NOT_FOUND, 'Period not found');
      if (period.status !== 'open') {
        return fail(reply, ERROR_CODES.VALIDATION, `period is ${period.status}; refusing re-run`);
      }

      // The journal posts dated to the LAST day of the period (DJP convention
      // for monthly remittance). Guard against a closed fiscal period.
      const lastDay = new Date(Date.UTC(period.year, period.month, 0));
      const fiscal = await getOrCreateFiscalPeriod(request.db, request.tenantId, lastDay);
      if (isPeriodClosed(fiscal)) {
        return fail(reply, ERROR_CODES.PERIOD_CLOSED,
          `fiscal period ${fiscal.year}-${fiscal.month} is closed; cannot post payroll`);
      }

      // ── 1. Snapshot active employees ─────────────────────────────────
      const empList = await request.db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.tenantId, request.tenantId),
            eq(employees.status, 'active'),
            isNull(employees.deletedAt)
          )
        );
      if (empList.length === 0) {
        return fail(reply, ERROR_CODES.VALIDATION, 'no active employees to run payroll for');
      }

      // ── 2. Load BPJS rates effective on the last day of the period ───
      // Tenant-scoped rows override system defaults (tenant_id IS NULL).
      const lastDayStr = lastDay.toISOString().slice(0, 10);
      const rateRows = await request.db
        .select()
        .from(bpjsRates)
        .where(
          and(
            or(eq(bpjsRates.tenantId, request.tenantId), isNull(bpjsRates.tenantId))!,
            lte(bpjsRates.effectiveFrom, lastDayStr),
            or(isNull(bpjsRates.effectiveTo), sql`${bpjsRates.effectiveTo} >= ${lastDayStr}`)!
          )
        )
        .orderBy(
          // tenant overrides ranked first, then by most recent effective_from
          sql`CASE WHEN ${bpjsRates.tenantId} IS NULL THEN 1 ELSE 0 END`,
          desc(bpjsRates.effectiveFrom)
        );

      const ratesByProgram = new Map<string, BpjsRate>();
      for (const r of rateRows) {
        if (!ratesByProgram.has(r.program)) {
          ratesByProgram.set(r.program, {
            program: r.program as BpjsRate['program'],
            employerPct: Number(r.employerPct),
            employeePct: Number(r.employeePct),
            wageCap: r.wageCap === null ? null : Number(r.wageCap)
          });
        }
      }
      const rates = Array.from(ratesByProgram.values());

      // ── 3. Compute per-employee ──────────────────────────────────────
      type Line = {
        employeeId: string;
        gross: number;
        biayaJabatan: number;
        jhtEmployee: number;
        kesehatanEmployee: number;
        ptkp: number;
        pkp: number;
        pph21Annual: number;
        pph21Monthly: number;
        jkkEmployer: number;
        jkmEmployer: number;
        jhtEmployer: number;
        jpEmployer: number;
        jpEmployee: number;
        kesehatanEmployer: number;
        netTakeHome: number;
      };
      const lines: Line[] = [];
      let totalGross = 0;
      let totalPph21 = 0;
      let totalBpjsEmployee = 0;
      let totalBpjsEmployer = 0;
      let totalNet = 0;

      for (const emp of empList) {
        const gross = Number(emp.basicSalary);
        const bpjs = computeBpjs(gross, rates);
        // Annualize iuran pensiun (JHT employee + Kesehatan employee) for PPh21.
        const iuranAnnual = (bpjs.jhtEmployee + bpjs.kesehatanEmployee) * 12;
        const pph = computePph21({
          ptkpStatus: emp.ptkpStatus,
          grossMonthly: gross,
          iuranPensiunAnnual: iuranAnnual
        });
        const netTakeHome =
          gross - pph.pph21Monthly - bpjs.jhtEmployee - bpjs.jpEmployee - bpjs.kesehatanEmployee;

        const line: Line = {
          employeeId: emp.id,
          gross,
          biayaJabatan: pph.biayaJabatan / 12,
          jhtEmployee: bpjs.jhtEmployee,
          kesehatanEmployee: bpjs.kesehatanEmployee,
          ptkp: pph.ptkp,
          pkp: pph.pkp,
          pph21Annual: pph.pph21Annual,
          pph21Monthly: pph.pph21Monthly,
          jkkEmployer: bpjs.jkkEmployer,
          jkmEmployer: bpjs.jkmEmployer,
          jhtEmployer: bpjs.jhtEmployer,
          jpEmployer: bpjs.jpEmployer,
          jpEmployee: bpjs.jpEmployee,
          kesehatanEmployer: bpjs.kesehatanEmployer,
          netTakeHome
        };
        lines.push(line);
        totalGross += gross;
        totalPph21 += pph.pph21Monthly;
        totalBpjsEmployee += bpjs.totalEmployee;
        totalBpjsEmployer += bpjs.totalEmployer;
        totalNet += netTakeHome;
      }

      // ── 4. Insert run + lines (pre-generate run id for journal sourceId) ─
      const runId = newId();

      // CoA lookup for the journal.
      const coaRows = await request.db
        .select()
        .from(chartOfAccounts)
        .where(eq(chartOfAccounts.tenantId, request.tenantId));
      const coa = new Map(coaRows.map((r) => [r.code, r.id]));
      const coaGaji = coa.get('6-1000');
      const coaPph = coa.get('2-1200');
      const coaBpjs = coa.get('2-1400');
      const coaKas = coa.get('1-1000');
      if (!coaGaji || !coaPph || !coaBpjs || !coaKas) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'CoA missing one of 6-1000 / 2-1200 / 2-1400 / 1-1000 — cannot post payroll journal');
      }

      // Post journal first so the run row carries a valid journalId.
      const dayKey = period.year * 10000 + period.month * 100 + 1;
      const debitTotal = totalGross + totalBpjsEmployer;
      const creditTotal = totalPph21 + (totalBpjsEmployer + totalBpjsEmployee) + totalNet;
      // Sanity (should always balance within rounding).
      if (Math.abs(debitTotal - creditTotal) > 0.01) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'payroll journal would not balance', { debit: debitTotal, credit: creditTotal });
      }

      const [journal] = await request.db
        .insert(journals)
        .values({
          tenantId: request.tenantId,
          periodId: fiscal.id,
          journalType: 'payroll',
          sourceType: 'payroll_run',
          sourceId: runId,
          referenceNo: `JP-${dayKey}-${newId().slice(-6)}`,
          date: lastDayStr,
          description: `Payroll ${period.year}-${String(period.month).padStart(2, '0')}`,
          totalDebit: String(debitTotal),
          totalCredit: String(creditTotal),
          status: 'posted',
          postedAt: new Date(),
          postedBy: request.user!.sub
        })
        .returning();

      await request.db.insert(journalLines).values([
        {
          journalId: journal.id, tenantId: request.tenantId, accountId: coaGaji,
          debit: String(debitTotal), credit: '0',
          description: 'Gaji + tunjangan + employer BPJS'
        },
        {
          journalId: journal.id, tenantId: request.tenantId, accountId: coaPph,
          debit: '0', credit: String(totalPph21),
          description: 'Hutang PPh 21 (withholding)'
        },
        {
          journalId: journal.id, tenantId: request.tenantId, accountId: coaBpjs,
          debit: '0', credit: String(totalBpjsEmployer + totalBpjsEmployee),
          description: 'Hutang BPJS (employer + employee)'
        },
        {
          journalId: journal.id, tenantId: request.tenantId, accountId: coaKas,
          debit: '0', credit: String(totalNet),
          description: 'Net take-home paid'
        }
      ]);

      const [run] = await request.db
        .insert(payrollRuns)
        .values({
          id: runId,
          tenantId: request.tenantId,
          payrollPeriodId: period.id,
          journalId: journal.id,
          runBy: request.user!.sub,
          totalGross: String(totalGross),
          totalPph21: String(totalPph21),
          totalBpjsEmployee: String(totalBpjsEmployee),
          totalBpjsEmployer: String(totalBpjsEmployer),
          totalNet: String(totalNet)
        })
        .returning();

      await request.db.insert(payrollRunLines).values(
        lines.map((l) => ({
          payrollRunId: run.id,
          tenantId: request.tenantId,
          employeeId: l.employeeId,
          gross: String(l.gross),
          biayaJabatan: String(l.biayaJabatan),
          jhtEmployee: String(l.jhtEmployee),
          kesehatanEmployee: String(l.kesehatanEmployee),
          ptkp: String(l.ptkp),
          pkp: String(l.pkp),
          pph21Annual: String(l.pph21Annual),
          pph21Monthly: String(l.pph21Monthly),
          jkkEmployer: String(l.jkkEmployer),
          jkmEmployer: String(l.jkmEmployer),
          jhtEmployer: String(l.jhtEmployer),
          jpEmployer: String(l.jpEmployer),
          jpEmployee: String(l.jpEmployee),
          kesehatanEmployer: String(l.kesehatanEmployer),
          netTakeHome: String(l.netTakeHome)
        }))
      );

      await request.db
        .update(payrollPeriods)
        .set({ status: 'run' })
        .where(eq(payrollPeriods.id, period.id));

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'hr.payroll.run',
        resourceType: 'payroll_run',
        resourceId: run.id,
        diff: {
          after: {
            period: `${period.year}-${String(period.month).padStart(2, '0')}`,
            employees: empList.length,
            total_gross: totalGross,
            total_pph21: totalPph21,
            total_bpjs_employer: totalBpjsEmployer,
            total_bpjs_employee: totalBpjsEmployee,
            total_net: totalNet,
            journal_id: journal.id
          }
        },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: run });
    }
  );

  fastify.get(
    '/payroll/runs/:id',
    { preHandler: requirePermission('hr.payroll.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [run] = await request.db
        .select()
        .from(payrollRuns)
        .where(and(eq(payrollRuns.id, id), eq(payrollRuns.tenantId, request.tenantId)))
        .limit(1);
      if (!run) return fail(reply, ERROR_CODES.NOT_FOUND, 'Payroll run not found');
      const runLines = await request.db
        .select()
        .from(payrollRunLines)
        .where(eq(payrollRunLines.payrollRunId, id));
      return { data: { ...run, lines: runLines } };
    }
  );

  fastify.get(
    '/payroll/periods/:id/runs',
    { preHandler: requirePermission('hr.payroll.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [period] = await request.db
        .select()
        .from(payrollPeriods)
        .where(and(eq(payrollPeriods.id, id), eq(payrollPeriods.tenantId, request.tenantId)))
        .limit(1);
      if (!period) return fail(reply, ERROR_CODES.NOT_FOUND, 'Period not found');
      const list = await request.db
        .select()
        .from(payrollRuns)
        .where(eq(payrollRuns.payrollPeriodId, id))
        .orderBy(desc(payrollRuns.runAt));
      return { data: { period, runs: list } };
    }
  );

  // Expose current BPJS rate snapshot for UI display.
  fastify.get(
    '/bpjs-rates',
    { preHandler: requirePermission('hr.employee.read') },
    async (request) => {
      const today = new Date().toISOString().slice(0, 10);
      const list = await request.db
        .select()
        .from(bpjsRates)
        .where(
          and(
            or(eq(bpjsRates.tenantId, request.tenantId), isNull(bpjsRates.tenantId))!,
            lte(bpjsRates.effectiveFrom, today)
          )
        )
        .orderBy(
          sql`CASE WHEN ${bpjsRates.tenantId} IS NULL THEN 1 ELSE 0 END`,
          bpjsRates.program,
          desc(bpjsRates.effectiveFrom)
        );
      return { data: list };
    }
  );
}
