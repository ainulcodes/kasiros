import {
  pgTable,
  text,
  integer,

  boolean,
  timestamp,
  date
} from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

// ─── Chart of Accounts ────────────────────────────────────────────────────
export const chartOfAccounts = pgTable('chart_of_account', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  normalBalance: text('normal_balance').notNull(),
  parentId: text('parent_id'),
  isPostable: boolean('is_postable').notNull().default(true),
  isSystem: boolean('is_system').notNull().default(false),
  cashFlowClass: text('cash_flow_class'),
  outletScope: text('outlet_scope').default('global'),
  outletId: text('outlet_id'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Fiscal periods ──────────────────────────────────────────────────────
export const fiscalPeriods = pgTable('fiscal_period', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  year: integer('year').notNull(),
  month: integer('month').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('open'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closedBy: text('closed_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Journals (append-only) ──────────────────────────────────────────────
export const journals = pgTable('journal', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  periodId: text('period_id').notNull(),
  outletId: text('outlet_id'),
  journalType: text('journal_type').notNull(),
  sourceType: text('source_type'),
  sourceId: text('source_id'),
  referenceNo: text('reference_no').notNull(),
  date: date('date').notNull(),
  description: text('description'),
  totalDebit: moneyColumn('total_debit').notNull(),
  totalCredit: moneyColumn('total_credit').notNull(),
  status: text('status').notNull().default('posted'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  postedBy: text('posted_by'),
  reversedByJournalId: text('reversed_by_journal_id'),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const journalLines = pgTable('journal_line', {
  id: idColumn(),
  journalId: text('journal_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  accountId: text('account_id').notNull(),
  outletId: text('outlet_id'),
  debit: moneyColumn('debit').notNull().default('0'),
  credit: moneyColumn('credit').notNull().default('0'),
  description: text('description'),
  customerId: text('customer_id'),
  productId: text('product_id'),
  ingredientId: text('ingredient_id'),
  costCenter: text('cost_center')
});
