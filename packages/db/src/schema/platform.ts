import { pgTable, text, timestamp, jsonb, primaryKey } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

// Platform Management (SaaS) tables — see migration 0031.

export const platformRoles = pgTable('platform_role', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const platformUserRoles = pgTable(
  'platform_user_role',
  {
    userId: text('user_id').notNull(),
    roleId: text('role_id').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).defaultNow().notNull(),
    grantedBy: text('granted_by')
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.roleId] })
  })
);

export const platformAuditLog = pgTable('platform_audit_log', {
  id: idColumn(),
  actorUserId: text('actor_user_id').notNull(),
  actorEmail: text('actor_email'),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  metadata: jsonb('metadata'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});
