import { pgTable, text, jsonb, timestamp, primaryKey } from 'drizzle-orm/pg-core';

export const tenantEngineConfig = pgTable(
  'tenant_engine_config',
  {
    tenantId: text('tenant_id').notNull(),
    engineId: text('engine_id').notNull(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    updatedBy: text('updated_by')
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantId, t.engineId, t.key] })
  })
);
