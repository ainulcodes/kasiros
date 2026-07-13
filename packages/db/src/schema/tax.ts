import { pgTable, text, integer, timestamp, date, bigint } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

// TECHNICAL_DESIGN §9.9.1 — NSFP allocation tracking. See migration 0030.

export const nsfpAllocations = pgTable('nsfp_allocation', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  branchCode: text('branch_code').notNull(),
  year: integer('year').notNull(),
  startNo: bigint('start_no', { mode: 'number' }).notNull(),
  endNo: bigint('end_no', { mode: 'number' }).notNull(),
  nextNo: bigint('next_no', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('active'),
  notes: text('notes'),
  allocatedAt: timestamp('allocated_at', { withTimezone: true }).defaultNow().notNull(),
  exhaustedAt: timestamp('exhausted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: text('created_by')
});

export const taxCalendarOverrides = pgTable('tax_calendar_override', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  dueDate: date('due_date').notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('pending'),
  doneAt: timestamp('done_at', { withTimezone: true }),
  doneBy: text('done_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});
