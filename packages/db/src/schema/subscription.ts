import { pgTable, text, timestamp, jsonb, primaryKey } from 'drizzle-orm/pg-core';

export const tenantSubscription = pgTable('tenant_subscription', {
  tenantId: text('tenant_id').primaryKey(),
  planId: text('plan_id').notNull().default('starter'),
  status: text('status').notNull().default('active'),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const tenantEngineGrant = pgTable(
  'tenant_engine_grant',
  {
    tenantId: text('tenant_id').notNull(),
    engineId: text('engine_id').notNull(),
    status: text('status').notNull().default('active'),
    config: jsonb('config').notNull().default({}),
    enabledAt: timestamp('enabled_at', { withTimezone: true }).defaultNow().notNull(),
    disabledAt: timestamp('disabled_at', { withTimezone: true })
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantId, t.engineId] })
  })
);
