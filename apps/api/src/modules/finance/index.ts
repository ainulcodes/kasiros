import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerFinanceRoutes } from './internal/journals.js';
import { registerFinanceReportRoutes } from './internal/reports.js';
import { registerManualJournalRoutes } from './internal/manual.js';
import { registerPeriodRoutes } from './internal/periods.js';
import { registerTaxRoutes } from './internal/tax.js';
import { registerNsfpRoutes } from './internal/nsfp.js';
import { registerTaxCalendarRoutes } from './internal/calendar.js';
import { provisionFinanceDefaults } from './internal/provision.js';
import { requireEngine } from '../../plugins/engine.js';

export const financeEngine = {
  id: 'finance' as const,
  name: 'Finance + Tax',
  dependsOn: [] as readonly string[],
  async register(fastify: FastifyInstance) {
    fastify.addHook('preHandler', requireEngine('finance'));
    await fastify.register(registerFinanceRoutes);
    await fastify.register(registerFinanceReportRoutes);
    await fastify.register(registerManualJournalRoutes);
    await fastify.register(registerPeriodRoutes);
    await fastify.register(registerTaxRoutes);
    await fastify.register(registerNsfpRoutes);
    await fastify.register(registerTaxCalendarRoutes);
  },
  async provision(db: NodePgDatabase, tenantId: string) {
    await provisionFinanceDefaults(db, tenantId);
  }
} as const;
