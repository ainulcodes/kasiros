import { pgTable, text, integer, numeric, timestamp } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

export const kdsTickets = pgTable('kds_ticket', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  transactionId: text('transaction_id').notNull(),
  transactionItemId: text('transaction_item_id').notNull(),
  stationId: text('station_id'),
  productName: text('product_name').notNull(),
  qty: numeric('qty', { precision: 12, scale: 4 }).notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('fired'),
  firedAt: timestamp('fired_at', { withTimezone: true }).defaultNow().notNull(),
  inProgressAt: timestamp('in_progress_at', { withTimezone: true }),
  readyAt: timestamp('ready_at', { withTimezone: true }),
  servedAt: timestamp('served_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  preparedBy: text('prepared_by'),
  sequenceNumber: integer('sequence_number'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});
