// Typed event catalog (TECHNICAL_DESIGN §4.4 / ARCHITECTURE.md Gap C).
//
// Every domain event has a Zod schema here. The producer calls
// `enqueueEvent('master.product.created', payload)` — the api wrapper
// validates the payload against the schema before inserting into `event_outbox`,
// so a malformed event can't ship.
//
// Schema-evolution rule (locked, ARCHITECTURE.md §2 D3):
//   - Add new fields with a `schema_version` literal bump.
//   - Never remove fields. Never change types.
//   - Old consumers ignore unknown new fields.

import { z } from 'zod';

// ---- master ----
export const masterProductCreated = z.object({
  schema_version: z.literal(1),
  product_id: z.string(),
  sku: z.string(),
  name: z.string()
});

// ---- pos (placeholders for upcoming Sprint 5; the full payload shape arrives with the engine) ----
export const posTransactionCommitted = z.object({
  schema_version: z.literal(1),
  transaction_id: z.string(),
  outlet_id: z.string(),
  total: z.string()
});

export const posTransactionVoided = z.object({
  schema_version: z.literal(1),
  transaction_id: z.string(),
  outlet_id: z.string(),
  reversed_journal_id: z.string().nullable(),
  reason: z.string().nullable()
});

// ---- inventory ----
export const inventoryStockConsumed = z.object({
  schema_version: z.literal(1),
  movement_id: z.string(),
  ingredient_id: z.string(),
  warehouse_id: z.string(),
  qty: z.string()
});

export const inventoryGoodsReceiptCreated = z.object({
  schema_version: z.literal(1),
  goods_receipt_id: z.string(),
  journal_id: z.string().nullable(),
  total: z.string(),
  lines: z.number()
});

export const inventoryOpnameCommitted = z.object({
  schema_version: z.literal(1),
  session_id: z.string(),
  warehouse_id: z.string(),
  journal_id: z.string().nullable(),
  variance_value: z.string(),
  adjusted_lines: z.number()
});

// ---- finance ----
export const financeJournalPosted = z.object({
  schema_version: z.literal(1),
  journal_id: z.string(),
  total_debit: z.string(),
  total_credit: z.string()
});

export const financePeriodClosed = z.object({
  schema_version: z.literal(1),
  period_id: z.string(),
  year: z.number(),
  month: z.number(),
  closing_journal_id: z.string().nullable(),
  net_income: z.string()
});

export const EVENT_SCHEMAS = {
  'master.product.created':     masterProductCreated,
  'pos.transaction.committed':  posTransactionCommitted,
  'pos.transaction.voided':     posTransactionVoided,
  'inventory.stock.consumed':   inventoryStockConsumed,
  'inventory.goods_receipt.created': inventoryGoodsReceiptCreated,
  'inventory.opname.committed':      inventoryOpnameCommitted,
  'finance.journal.posted':     financeJournalPosted,
  'finance.period.closed':      financePeriodClosed
} as const;

export type EventName = keyof typeof EVENT_SCHEMAS;
export type EventPayload<N extends EventName> = z.infer<(typeof EVENT_SCHEMAS)[N]>;

// Producer → consumer registry. Filled in as engines land. Consumed by the
// in-process relay to know which subscribers to dispatch to (and by the future
// PubSubPublisher to know which topic to use).
export const EVENT_PRODUCERS: Record<EventName, string> = {
  'master.product.created':    'master',
  'pos.transaction.committed': 'pos',
  'pos.transaction.voided':    'pos',
  'inventory.stock.consumed':  'inventory',
  'inventory.goods_receipt.created': 'inventory',
  'inventory.opname.committed':      'inventory',
  'finance.journal.posted':    'finance',
  'finance.period.closed':     'finance'
};
