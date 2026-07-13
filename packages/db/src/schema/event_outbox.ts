import { pgTable, text, jsonb, timestamp } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

export const eventOutbox = pgTable('event_outbox', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  type: text('type').notNull(),
  payload: jsonb('payload').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true })
});
