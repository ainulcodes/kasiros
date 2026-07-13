import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { chartOfAccounts, journals, journalLines, fiscalPeriods } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';

// Sprint 5: read-only views of CoA + journals. Manual journal entry endpoint
// arrives in Sprint 9 (Finance Maturity).

export async function registerFinanceRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/chart-of-accounts',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(chartOfAccounts)
        .where(eq(chartOfAccounts.tenantId, request.tenantId))
        .orderBy(chartOfAccounts.code);
      return { data: list };
    }
  );

  fastify.get(
    '/journals',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { source_id?: string; type?: string };
      const filters = [eq(journals.tenantId, request.tenantId)];
      if (q.source_id) filters.push(eq(journals.sourceId, q.source_id));
      if (q.type) filters.push(eq(journals.journalType, q.type));
      const list = await request.db
        .select()
        .from(journals)
        .where(and(...filters))
        .orderBy(desc(journals.date), desc(journals.createdAt))
        .limit(200);
      return { data: list };
    }
  );

  fastify.get(
    '/journals/:id',
    { preHandler: requirePermission('finance.report.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [journal] = await request.db
        .select()
        .from(journals)
        .where(and(eq(journals.id, id), eq(journals.tenantId, request.tenantId)))
        .limit(1);
      if (!journal) return fail(reply, ERROR_CODES.NOT_FOUND, 'Journal not found');
      const lines = await request.db
        .select()
        .from(journalLines)
        .where(eq(journalLines.journalId, id));
      return { data: { ...journal, lines } };
    }
  );

  fastify.get(
    '/fiscal-periods',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const list = await request.db
        .select()
        .from(fiscalPeriods)
        .where(eq(fiscalPeriods.tenantId, request.tenantId))
        .orderBy(desc(fiscalPeriods.year), desc(fiscalPeriods.month));
      return { data: list };
    }
  );
}
