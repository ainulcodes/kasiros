import { pgTable, text, integer, numeric, timestamp } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

// ─── Employee master ─────────────────────────────────────────────────────
export const employees = pgTable('employee', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  code: text('code'),
  name: text('name').notNull(),
  nik: text('nik'),                                                 // 16-digit national ID
  npwp: text('npwp'),
  ptkpStatus: text('ptkp_status').notNull().default('TK/0'),
  basicSalary: numeric('basic_salary', { precision: 18, scale: 2 }).notNull().default('0'),
  bankName: text('bank_name'),
  bankAccountNo: text('bank_account_no'),
  email: text('email'),
  phone: text('phone'),
  joinedAt: text('joined_at'),                                      // date string YYYY-MM-DD
  terminatedAt: text('terminated_at'),
  status: text('status').notNull().default('active'),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

// ─── BPJS rates (§9.11) ──────────────────────────────────────────────────
// tenant_id NULL = system default; tenant-scoped rows override.
export const bpjsRates = pgTable('bpjs_rate', {
  id: idColumn(),
  tenantId: text('tenant_id'),                                      // nullable
  program: text('program').notNull(),                               // jkk|jkm|jht|jp|kesehatan
  effectiveFrom: text('effective_from').notNull(),                  // date YYYY-MM-DD
  effectiveTo: text('effective_to'),
  employerPct: numeric('employer_pct', { precision: 6, scale: 4 }).notNull(),
  employeePct: numeric('employee_pct', { precision: 6, scale: 4 }).notNull(),
  wageCap: numeric('wage_cap', { precision: 18, scale: 2 }),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Payroll period + run ────────────────────────────────────────────────
export const payrollPeriods = pgTable('payroll_period', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  status: text('status').notNull().default('open'),                 // open|run|closed
  openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const payrollRuns = pgTable('payroll_run', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  payrollPeriodId: text('payroll_period_id').notNull(),
  journalId: text('journal_id'),
  runAt: timestamp('run_at', { withTimezone: true }).defaultNow().notNull(),
  runBy: text('run_by').notNull(),
  totalGross: numeric('total_gross', { precision: 18, scale: 2 }).notNull().default('0'),
  totalPph21: numeric('total_pph21', { precision: 18, scale: 2 }).notNull().default('0'),
  totalBpjsEmployee: numeric('total_bpjs_employee', { precision: 18, scale: 2 }).notNull().default('0'),
  totalBpjsEmployer: numeric('total_bpjs_employer', { precision: 18, scale: 2 }).notNull().default('0'),
  totalNet: numeric('total_net', { precision: 18, scale: 2 }).notNull().default('0'),
  notes: text('notes')
});

export const payrollRunLines = pgTable('payroll_run_line', {
  id: idColumn(),
  payrollRunId: text('payroll_run_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  employeeId: text('employee_id').notNull(),
  gross: numeric('gross', { precision: 18, scale: 2 }).notNull(),
  biayaJabatan: numeric('biaya_jabatan', { precision: 18, scale: 2 }).notNull(),
  jhtEmployee: numeric('jht_employee', { precision: 18, scale: 2 }).notNull(),
  kesehatanEmployee: numeric('kesehatan_employee', { precision: 18, scale: 2 }).notNull(),
  ptkp: numeric('ptkp', { precision: 18, scale: 2 }).notNull(),
  pkp: numeric('pkp', { precision: 18, scale: 2 }).notNull(),
  pph21Annual: numeric('pph21_annual', { precision: 18, scale: 2 }).notNull(),
  pph21Monthly: numeric('pph21_monthly', { precision: 18, scale: 2 }).notNull(),
  jkkEmployer: numeric('jkk_employer', { precision: 18, scale: 2 }).notNull(),
  jkmEmployer: numeric('jkm_employer', { precision: 18, scale: 2 }).notNull(),
  jhtEmployer: numeric('jht_employer', { precision: 18, scale: 2 }).notNull(),
  jpEmployer: numeric('jp_employer', { precision: 18, scale: 2 }).notNull(),
  jpEmployee: numeric('jp_employee', { precision: 18, scale: 2 }).notNull(),
  kesehatanEmployer: numeric('kesehatan_employer', { precision: 18, scale: 2 }).notNull(),
  netTakeHome: numeric('net_take_home', { precision: 18, scale: 2 }).notNull()
});
