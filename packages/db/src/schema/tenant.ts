import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

export const tenants = pgTable('tenants', {
  // No $defaultFn here: the tenant id is the JWT `tid` claim, set explicitly
  // by the caller. The idColumn helper still applies (consistent typing).
  id: idColumn(),
  name: text('name').notNull(),
  status: text('status').notNull().default('active'),
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  suspendedBy: text('suspended_by'),
  suspendReason: text('suspend_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});
