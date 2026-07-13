import { pgTable, text, numeric, boolean, timestamp } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

export const refunds = pgTable('refund', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  transactionId: text('transaction_id').notNull(),
  outletId: text('outlet_id').notNull(),
  totalAmount: moneyColumn('total_amount').notNull(),
  reason: text('reason'),
  performedBy: text('performed_by').notNull(),
  approvedBy: text('approved_by'),
  returnToStock: boolean('return_to_stock').notNull().default(false),
  refundedPaymentId: text('refunded_payment_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const refundItems = pgTable('refund_item', {
  id: idColumn(),
  refundId: text('refund_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  transactionItemId: text('transaction_item_id').notNull(),
  qty: numeric('qty', { precision: 12, scale: 4 }).notNull(),
  amount: moneyColumn('amount').notNull(),
  returnToStock: boolean('return_to_stock').notNull().default(false)
});
