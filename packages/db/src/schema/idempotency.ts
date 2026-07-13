import { pgTable, text, jsonb, timestamp, smallint, primaryKey, customType } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; notNull: true; default: false }>({
  dataType() {
    return 'bytea';
  }
});

export const idempotencyRecords = pgTable('idempotency_records', {
  tenantId: text('tenant_id').notNull(),
  key: text('key').notNull(),
  requestHash: bytea('request_hash').notNull(),
  responseStatus: smallint('response_status').notNull(),
  responseBody: jsonb('response_body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
}, (table) => ({
  pk: primaryKey({ columns: [table.tenantId, table.key] })
}));
