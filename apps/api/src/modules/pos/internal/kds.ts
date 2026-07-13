import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { kdsTickets } from '@kasiros/db';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';

// /v1/pos/kds/* — Sprint 6 MVP polling-based queue. WebSocket layer can subscribe
// to outbox `pos.transaction.committed` events later (TECHNICAL_DESIGN §6.9).

export async function registerKdsRoutes(fastify: FastifyInstance) {
  // Pending tickets — KDS clients poll this every 1–2s.
  fastify.get(
    '/kds/tickets',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request) => {
      const q = request.query as { outlet_id?: string; station_id?: string; status?: string };
      const filters = [eq(kdsTickets.tenantId, request.tenantId)];
      if (q.outlet_id) filters.push(eq(kdsTickets.outletId, q.outlet_id));
      if (q.station_id) filters.push(eq(kdsTickets.stationId, q.station_id));
      if (q.status) {
        filters.push(eq(kdsTickets.status, q.status));
      } else {
        // Default: only show fired + in-progress (pending kitchen work).
        filters.push(inArray(kdsTickets.status, ['fired', 'in_progress']));
      }
      const list = await request.db
        .select()
        .from(kdsTickets)
        .where(and(...filters))
        .orderBy(asc(kdsTickets.firedAt));
      return { data: list };
    }
  );

  // Mark a ticket as in-progress / ready / served / cancelled.
  fastify.post(
    '/kds/tickets/:id/transitions',
    { preHandler: requirePermission('pos.transaction.create') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { to?: 'in_progress' | 'ready' | 'served' | 'cancelled' };
      if (!body?.to) return fail(reply, ERROR_CODES.VALIDATION, 'to is required');

      const stamp = new Date();
      const set: Record<string, unknown> = { status: body.to };
      if (body.to === 'in_progress') set.inProgressAt = stamp;
      if (body.to === 'ready') set.readyAt = stamp;
      if (body.to === 'served') set.servedAt = stamp;
      if (body.to === 'cancelled') set.cancelledAt = stamp;
      if (body.to === 'in_progress' || body.to === 'ready') set.preparedBy = request.user!.sub;

      const [updated] = await request.db
        .update(kdsTickets)
        .set(set)
        .where(and(eq(kdsTickets.id, id), eq(kdsTickets.tenantId, request.tenantId)))
        .returning();
      if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'Ticket not found');

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: `pos.kds.${body.to}`,
        resourceType: 'kds_ticket',
        resourceId: id,
        diff: { after: { status: body.to } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: updated };
    }
  );
}
