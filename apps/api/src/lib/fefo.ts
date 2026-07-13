import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { batches, stockMovementBatchAllocs } from '@kasiros/db';

// TECHNICAL_DESIGN §8.4 — FEFO (First-Expired-First-Out) allocator.
//
// Pure side-effect: walks `batch` rows for an (ingredient, warehouse) in FEFO
// order, decrements qty_remaining, and records per-batch allocs against the
// caller's stock_movement id. The caller's materialized balance update is
// SEPARATE — the balance stays authoritative for "is there enough?" checks,
// the alloc table adds traceability + expiry visibility.
//
// FEFO ordering: by expiry_date ASC NULLS LAST, then received_at ASC.
// Only 'active' batches with qty_remaining > 0 are considered.
//
// Back-compatibility: if no batches exist for this (ingredient, warehouse),
// the function records zero allocs and returns. Callers MUST treat that as
// "balance path only, no batch tracking for this ingredient" — they continue
// to update the balance directly.

export type FefoResult = {
  allocated: number;             // total qty pulled from batches (may be < requested)
  shortfall: number;             // requested − allocated; 0 = fully covered by batches
  allocs: { batchId: string; qty: number }[];
};

export async function allocateFefo(
  db: NodePgDatabase,
  tenantId: string,
  ingredientId: string,
  warehouseId: string,
  requested: number,                                  // positive number
  stockMovementId: string                             // soft-FK back to the consuming movement
): Promise<FefoResult> {
  if (requested <= 0) return { allocated: 0, shortfall: 0, allocs: [] };

  const candidates = await db
    .select({
      id: batches.id,
      qtyRemaining: batches.qtyRemaining,
      expiryDate: batches.expiryDate,
      receivedAt: batches.receivedAt
    })
    .from(batches)
    .where(
      and(
        eq(batches.tenantId, tenantId),
        eq(batches.ingredientId, ingredientId),
        eq(batches.warehouseId, warehouseId),
        eq(batches.status, 'active'),
        gt(batches.qtyRemaining, '0')
      )
    )
    // Drizzle doesn't expose NULLS LAST cleanly; we sort in JS for a small list.
    .orderBy(asc(batches.receivedAt));

  if (candidates.length === 0) {
    return { allocated: 0, shortfall: requested, allocs: [] };
  }

  // FEFO: sort by expiry (nulls last), then by receivedAt.
  candidates.sort((a, b) => {
    if (a.expiryDate && b.expiryDate) return a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0;
    if (a.expiryDate && !b.expiryDate) return -1;
    if (!a.expiryDate && b.expiryDate) return 1;
    return a.receivedAt < b.receivedAt ? -1 : 1;
  });

  let remaining = requested;
  const allocs: { batchId: string; qty: number }[] = [];
  for (const c of candidates) {
    if (remaining <= 0) break;
    const avail = Number(c.qtyRemaining);
    const take = Math.min(avail, remaining);
    if (take <= 0) continue;

    await db
      .update(batches)
      .set({
        qtyRemaining: sql`${batches.qtyRemaining} - ${String(take)}`,
        updatedAt: new Date()
      })
      .where(eq(batches.id, c.id));

    await db.insert(stockMovementBatchAllocs).values({
      tenantId,
      stockMovementId,
      batchId: c.id,
      qty: String(-take)                              // negative = consumed
    });

    allocs.push({ batchId: c.id, qty: take });
    remaining -= take;
  }

  return {
    allocated: requested - remaining,
    shortfall: Math.max(0, remaining),
    allocs
  };
}

// Reverse the allocs of a previous movement, bumping batch.qty_remaining back
// up. Used by void / refund-with-return-to-stock to put exact-batch quantities
// back where they came from (so FEFO ordering stays honest).
//
// Returns the count of batches touched; the caller already has the qty totals
// from the existing balance reversal path.
export async function reverseAllocsFor(
  db: NodePgDatabase,
  tenantId: string,
  originalStockMovementId: string,
  reverseStockMovementId: string                       // the new movement id we're posting (e.g. the in_void)
): Promise<number> {
  const rows = await db
    .select()
    .from(stockMovementBatchAllocs)
    .where(
      and(
        eq(stockMovementBatchAllocs.tenantId, tenantId),
        eq(stockMovementBatchAllocs.stockMovementId, originalStockMovementId)
      )
    );

  for (const r of rows) {
    const qty = Number(r.qty);                         // negative for original consumption
    if (qty === 0) continue;
    const returnQty = -qty;                            // flip the sign
    await db
      .update(batches)
      .set({
        qtyRemaining: sql`${batches.qtyRemaining} + ${String(returnQty)}`,
        updatedAt: new Date()
      })
      .where(eq(batches.id, r.batchId));

    await db.insert(stockMovementBatchAllocs).values({
      tenantId,
      stockMovementId: reverseStockMovementId,
      batchId: r.batchId,
      qty: String(returnQty)                           // positive = returned
    });
  }
  return rows.length;
}
