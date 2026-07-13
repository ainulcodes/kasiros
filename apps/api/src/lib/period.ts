import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import { fiscalPeriods } from '@kasiros/db';

// Shared by every auto-poster (POS commit/refund/void, inventory GRN/opname)
// and the finance manual-post endpoint. Returns the row for the month
// containing `when`, creating it lazily. Read-only callers should use this
// for lookup as well.
export async function getOrCreateFiscalPeriod(
  db: NodePgDatabase,
  tenantId: string,
  when: Date
): Promise<typeof fiscalPeriods.$inferSelect> {
  const year = when.getUTCFullYear();
  const month = when.getUTCMonth() + 1;
  const [existing] = await db
    .select()
    .from(fiscalPeriods)
    .where(
      and(
        eq(fiscalPeriods.tenantId, tenantId),
        eq(fiscalPeriods.year, year),
        eq(fiscalPeriods.month, month)
      )
    )
    .limit(1);
  if (existing) return existing;
  const startsAt = new Date(Date.UTC(year, month - 1, 1));
  const endsAt = new Date(Date.UTC(year, month, 1));
  const [created] = await db
    .insert(fiscalPeriods)
    .values({ tenantId, year, month, startsAt, endsAt })
    .returning();
  return created;
}

export function isPeriodClosed(period: typeof fiscalPeriods.$inferSelect): boolean {
  return period.status === 'closed';
}
