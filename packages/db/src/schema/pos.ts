import {
  pgTable,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  jsonb,
  time
} from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

// ─── Outlet ───────────────────────────────────────────────────────────────
export const outlets = pgTable('outlet', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('Asia/Jakarta'),
  fiscalDayCutoff: time('fiscal_day_cutoff').notNull().default('00:00'),
  defaultTaxRate: numeric('default_tax_rate', { precision: 5, scale: 2 }).notNull().default('11.00'),
  serviceChargePct: numeric('service_charge_pct', { precision: 5, scale: 2 }).default('0'),
  roundingStrategy: text('rounding_strategy'),
  roundingDirection: text('rounding_direction').default('down'),
  currency: text('currency').notNull().default('IDR'),
  status: text('status').notNull().default('active'),
  config: jsonb('config').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

// ─── Shift ────────────────────────────────────────────────────────────────
export const shifts = pgTable('shift', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  userId: text('user_id').notNull(),
  status: text('status').notNull().default('open'),
  openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  openingFloat: moneyColumn('opening_float').notNull().default('0'),
  cashCounted: moneyColumn('cash_counted'),
  cashExpected: moneyColumn('cash_expected'),
  variance: moneyColumn('variance'),
  varianceReason: text('variance_reason'),
  closedReport: jsonb('closed_report')
});

// ─── Transaction (renamed posTransactions to avoid SQL keyword clash) ─────
export const posTransactions = pgTable('pos_transaction', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  shiftId: text('shift_id').notNull(),
  clientId: text('client_id'),                                      // sync idempotency (§6.8)
  customerId: text('customer_id'),
  sessionId: text('session_id'),                                    // FK to order_session, nullable for kiosk model
  receiptNumber: text('receipt_number').notNull(),
  status: text('status').notNull().default('open'),
  orderType: text('order_type').notNull().default('dine_in'),
  pax: integer('pax').notNull().default(1),
  subtotal: moneyColumn('subtotal').notNull().default('0'),
  discountTotal: moneyColumn('discount_total').notNull().default('0'),
  serviceCharge: moneyColumn('service_charge').notNull().default('0'),
  taxTotal: moneyColumn('tax_total').notNull().default('0'),
  rounding: moneyColumn('rounding').notNull().default('0'),
  gratuity: moneyColumn('gratuity').notNull().default('0'),
  grandTotal: moneyColumn('grand_total').notNull().default('0'),
  paidTotal: moneyColumn('paid_total').notNull().default('0'),
  changeDue: moneyColumn('change_due').notNull().default('0'),
  currency: text('currency').notNull().default('IDR'),
  notes: text('notes'),
  openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  voidedBy: text('voided_by'),
  voidReason: text('void_reason'),
  deviceId: text('device_id'),
  source: text('source').notNull().default('pos'),
  fakturPajakNo: text('faktur_pajak_no'),                            // NSFP-allocated, set at commit for NPWP customers
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const posTransactionItems = pgTable('pos_transaction_item', {
  id: idColumn(),
  transactionId: text('transaction_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  productId: text('product_id').notNull(),
  variantId: text('variant_id'),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  qty: numeric('qty', { precision: 12, scale: 4 }).notNull(),
  unit: text('unit').notNull().default('pcs'),
  unitPrice: moneyColumn('unit_price').notNull(),
  lineSubtotal: moneyColumn('line_subtotal').notNull(),
  lineDiscount: moneyColumn('line_discount').notNull().default('0'),
  taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxInclusive: boolean('tax_inclusive').notNull().default(true),
  taxAmount: moneyColumn('tax_amount').notNull().default('0'),
  lineTotal: moneyColumn('line_total').notNull(),
  hppUnit: moneyColumn('hpp_unit'),
  notes: text('notes'),
  status: text('status').notNull().default('active'),
  sortOrder: integer('sort_order').notNull().default(0)
});

// ─── Sync op log (§6.8.4) — idempotency for ops other than transaction.create ─
// (which is already handled by pos_transaction.client_id).
export const syncOpLogs = pgTable('sync_op_log', {
  tenantId: text('tenant_id').notNull(),
  clientOpId: text('client_op_id').notNull(),
  opType: text('op_type').notNull(),
  responseJson: jsonb('response_json').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Restaurant table + order session (§6.3, §6.4.2, §6.4.4) ────────────
export const restaurantTables = pgTable('restaurant_table', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  code: text('code').notNull(),
  label: text('label'),
  capacity: integer('capacity').notNull().default(2),
  status: text('status').notNull().default('available'),            // available|occupied|reserved|dirty|blocked
  currentSessionId: text('current_session_id'),                     // soft FK (cyclic with order_session)
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

export const orderSessions = pgTable('order_session', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  tableId: text('table_id'),                                        // null = takeaway / delivery
  status: text('status').notNull().default('open'),                 // open|closed|voided
  pax: integer('pax').notNull().default(1),
  openedBy: text('opened_by').notNull(),
  openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
  closedBy: text('closed_by'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Cash drawer movement (§6.3) ─────────────────────────────────────────
// Paid-in / paid-out / drop legs against an open shift. Append-only; the
// Z-report sums these to reconcile the physical drawer.
export const cashDrawerMovements = pgTable('cash_drawer_movement', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  shiftId: text('shift_id').notNull(),
  outletId: text('outlet_id').notNull(),
  type: text('type').notNull(),                                     // 'pay_in' | 'pay_out' | 'drop'
  amount: moneyColumn('amount').notNull(),                          // always positive; sign implied by type
  reason: text('reason'),
  performedBy: text('performed_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const payments = pgTable('payment', {
  id: idColumn(),
  transactionId: text('transaction_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  method: text('method').notNull(),
  provider: text('provider'),
  amount: moneyColumn('amount').notNull(),
  currency: text('currency').notNull().default('IDR'),
  fxRate: numeric('fx_rate', { precision: 18, scale: 8 }).notNull().default('1'),
  amountIdr: moneyColumn('amount_idr').notNull(),
  reference: text('reference'),
  status: text('status').notNull().default('settled'),
  settledAt: timestamp('settled_at', { withTimezone: true }),
  failedAt: timestamp('failed_at', { withTimezone: true }),
  failureReason: text('failure_reason'),
  rawResponse: jsonb('raw_response'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});
