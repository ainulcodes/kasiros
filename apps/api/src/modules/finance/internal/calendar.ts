import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { taxCalendarOverrides } from '@kasiros/db';
import { requirePermission } from '../../../plugins/permissions.js';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { recordAudit } from '../../../lib/audit.js';

// TECHNICAL_DESIGN §9.10 — Indonesian tax calendar.
//
// The base calendar is generated deterministically per fiscal month:
//   • PPN (SPT Masa PPN)      — last day of the FOLLOWING month
//   • PPh 21 deposit           — 10th of the FOLLOWING month
//   • PPh 21 SPT Masa          — 20th of the FOLLOWING month
//   • PPh 25 (installment)     — 15th of the FOLLOWING month
//   • BPJS Kesehatan payment   — 10th of the FOLLOWING month
//   • BPJS Ketenagakerjaan     — 15th of the FOLLOWING month
//
// On top of the derived list we layer per-tenant overrides (one-off items
// like SPT Tahunan, audit deadlines, BPJS rate-change deadlines). Operators
// mark items 'done' as they remit; that state is persisted in
// tax_calendar_override.

type DerivedEvent = {
  source: 'derived';
  due_date: string;             // YYYY-MM-DD
  category: 'ppn' | 'pph21' | 'pph25' | 'bpjs';
  title: string;
};

function addMonth(year: number, month: number, delta: number): { y: number; m: number } {
  const y = year + Math.floor((month - 1 + delta) / 12);
  const m = ((month - 1 + delta) % 12 + 12) % 12 + 1;
  return { y, m };
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function fmt(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Derive the recurring tax deadlines that fall within [from, to]. The
 * generator walks ALL fiscal months whose deadlines could land in that
 * range — that's the prior month (since most fall in the month AFTER the
 * fiscal period) plus the range itself.
 */
export function deriveTaxDeadlines(from: string, to: string): DerivedEvent[] {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);

  const out: DerivedEvent[] = [];
  // Walk from one month before the range (its deadlines fall in `from` month)
  // to the last fiscal month whose deadlines could still land in range.
  let cursor = addMonth(fy, fm, -1);
  const endCursor = addMonth(ty, tm, 0);

  const pushIfInRange = (ev: DerivedEvent) => {
    if (ev.due_date >= from && ev.due_date <= to) out.push(ev);
  };

  while (
    cursor.y < endCursor.y ||
    (cursor.y === endCursor.y && cursor.m <= endCursor.m)
  ) {
    const fiscalLabel = `${cursor.y}-${String(cursor.m).padStart(2, '0')}`;
    const next = addMonth(cursor.y, cursor.m, 1);
    const lastDayNext = lastDayOfMonth(next.y, next.m);

    pushIfInRange({
      source: 'derived',
      due_date: fmt(next.y, next.m, Math.min(10, lastDayNext)),
      category: 'pph21',
      title: `PPh 21 deposit — masa ${fiscalLabel}`
    });
    pushIfInRange({
      source: 'derived',
      due_date: fmt(next.y, next.m, Math.min(10, lastDayNext)),
      category: 'bpjs',
      title: `BPJS Kesehatan — masa ${fiscalLabel}`
    });
    pushIfInRange({
      source: 'derived',
      due_date: fmt(next.y, next.m, Math.min(15, lastDayNext)),
      category: 'pph25',
      title: `PPh 25 installment — masa ${fiscalLabel}`
    });
    pushIfInRange({
      source: 'derived',
      due_date: fmt(next.y, next.m, Math.min(15, lastDayNext)),
      category: 'bpjs',
      title: `BPJS Ketenagakerjaan — masa ${fiscalLabel}`
    });
    pushIfInRange({
      source: 'derived',
      due_date: fmt(next.y, next.m, Math.min(20, lastDayNext)),
      category: 'pph21',
      title: `SPT Masa PPh 21 — masa ${fiscalLabel}`
    });
    pushIfInRange({
      source: 'derived',
      due_date: fmt(next.y, next.m, lastDayNext),
      category: 'ppn',
      title: `SPT Masa PPN — masa ${fiscalLabel}`
    });

    cursor = next;
  }

  return out;
}

export async function registerTaxCalendarRoutes(fastify: FastifyInstance) {
  // ── GET /v1/finance/tax/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD ──────
  // Returns derived + override events merged + sorted by due_date.
  fastify.get(
    '/tax/calendar',
    { preHandler: requirePermission('finance.report.read') },
    async (request, reply) => {
      const q = request.query as { from?: string; to?: string };
      // Default window: today through end-of-next-month.
      const today = new Date();
      const defaultFrom = today.toISOString().slice(0, 10);
      const nextMonth = addMonth(today.getUTCFullYear(), today.getUTCMonth() + 1, 1);
      const defaultTo = fmt(nextMonth.y, nextMonth.m, lastDayOfMonth(nextMonth.y, nextMonth.m));

      const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : defaultFrom;
      const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : defaultTo;

      if (from > to) {
        return fail(reply, ERROR_CODES.VALIDATION, 'from must be <= to');
      }

      const derived = deriveTaxDeadlines(from, to);

      const overrides = await request.db
        .select()
        .from(taxCalendarOverrides)
        .where(
          and(
            eq(taxCalendarOverrides.tenantId, request.tenantId),
            gte(taxCalendarOverrides.dueDate, from),
            lte(taxCalendarOverrides.dueDate, to)
          )
        )
        .orderBy(asc(taxCalendarOverrides.dueDate));

      const events = [
        ...derived,
        ...overrides.map((o) => ({
          source: 'override' as const,
          id: o.id,
          due_date: o.dueDate,
          category: o.category,
          title: o.title,
          notes: o.notes,
          status: o.status,
          done_at: o.doneAt
        }))
      ];
      events.sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));

      return reply.send({ data: { from, to, events } });
    }
  );

  // ── POST /v1/finance/tax/calendar — record a one-off deadline ───────
  fastify.post(
    '/tax/calendar',
    { preHandler: requirePermission('finance.config') },
    async (request, reply) => {
      const body = request.body as {
        due_date?: unknown; category?: unknown; title?: unknown; notes?: unknown;
      };
      const dueDate = typeof body?.due_date === 'string' ? body.due_date.trim() : '';
      const category = typeof body?.category === 'string' ? body.category.trim() : '';
      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      const allowedCats = ['ppn', 'pph21', 'pph25', 'spt', 'bpjs', 'other'];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'due_date must be YYYY-MM-DD');
      }
      if (!allowedCats.includes(category)) {
        return fail(reply, ERROR_CODES.VALIDATION, `category must be one of ${allowedCats.join(', ')}`);
      }
      if (!title || title.length > 200) {
        return fail(reply, ERROR_CODES.VALIDATION, 'title required (1..200 chars)');
      }
      const [created] = await request.db
        .insert(taxCalendarOverrides)
        .values({
          tenantId: request.tenantId,
          dueDate,
          category,
          title,
          notes: typeof body.notes === 'string' ? body.notes.slice(0, 1000) : null
        })
        .returning();
      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'finance.tax.calendar.create',
        resourceType: 'tax_calendar_override',
        resourceId: created.id,
        diff: { after: { dueDate, category, title } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });
      return reply.status(201).send({ data: created });
    }
  );

  // ── PATCH /v1/finance/tax/calendar/:id — mark done / skipped ────────
  fastify.patch(
    '/tax/calendar/:id',
    { preHandler: requirePermission('finance.config') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { status?: unknown };
      const status = typeof body?.status === 'string' ? body.status.trim() : '';
      if (!['pending', 'done', 'skipped'].includes(status)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'status must be pending | done | skipped');
      }
      const [existing] = await request.db
        .select()
        .from(taxCalendarOverrides)
        .where(
          and(eq(taxCalendarOverrides.id, id), eq(taxCalendarOverrides.tenantId, request.tenantId))
        )
        .limit(1);
      if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'calendar entry not found');

      const patch: Record<string, unknown> = { status };
      if (status === 'done') {
        patch.doneAt = new Date();
        patch.doneBy = request.user!.sub;
      } else {
        patch.doneAt = null;
        patch.doneBy = null;
      }

      const [updated] = await request.db
        .update(taxCalendarOverrides)
        .set(patch)
        .where(eq(taxCalendarOverrides.id, id))
        .returning();

      return { data: updated };
    }
  );

}
