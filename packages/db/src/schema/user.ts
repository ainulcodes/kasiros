import { pgTable, text, timestamp, boolean, primaryKey, uniqueIndex } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';

export const tenantUser = pgTable(
  'tenant_user',
  {
    id: idColumn(),
    tenantId: text('tenant_id').notNull(),
    externalId: text('external_id').notNull(),
    email: text('email'),
    displayName: text('display_name'),
    status: text('status').notNull().default('active'),
    mfaEnrolled: boolean('mfa_enrolled').notNull().default(false),
    invitedBy: text('invited_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true })
  },
  (t) => ({
    uniqueExternal: uniqueIndex('tenant_user_tenant_external').on(t.tenantId, t.externalId)
  })
);

export const tenantUserRole = pgTable(
  'tenant_user_role',
  {
    tenantId: text('tenant_id').notNull(),
    tenantUserId: text('tenant_user_id').notNull(),
    role: text('role').notNull()
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantUserId, t.role] })
  })
);

export const tenantUserOutletScope = pgTable(
  'tenant_user_outlet_scope',
  {
    tenantId: text('tenant_id').notNull(),
    tenantUserId: text('tenant_user_id').notNull(),
    outletId: text('outlet_id').notNull()
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantUserId, t.outletId] })
  })
);
