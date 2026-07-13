import { pgTable, text, jsonb, timestamp, customType } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

const bytea = customType<{ data: Buffer; notNull: false; default: false }>({
  dataType() {
    return 'bytea';
  }
});

const inet = customType<{ data: string; notNull: false; default: false }>({
  dataType() {
    return 'inet';
  }
});

export const auditLog = pgTable('audit_log', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  actorId: text('actor_id').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id').notNull(),
  diff: jsonb('diff'),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  outletId: text('outlet_id'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  prevHash: bytea('prev_hash'),
  hash: bytea('hash').notNull()
});
