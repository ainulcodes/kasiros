import { pgTable, text, integer, numeric, boolean, timestamp } from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

// ─── Supplier master ─────────────────────────────────────────────────────
// Owned by the procurement engine; distinct from `customer` (which lives in
// master). Both share an NPWP field shape but represent different parties
// (we buy from suppliers, we sell to customers).
export const suppliers = pgTable('supplier', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  code: text('code'),
  name: text('name').notNull(),
  npwp: text('npwp'),
  isPkp: boolean('is_pkp').notNull().default(false),
  address: text('address'),
  contactName: text('contact_name'),
  phone: text('phone'),
  email: text('email'),
  paymentTermsDays: integer('payment_terms_days').notNull().default(0),
  defaultCurrency: text('default_currency').notNull().default('IDR'),
  notes: text('notes'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

// ─── Purchase Order ──────────────────────────────────────────────────────
// State: draft → submitted → approved → partially_received → fully_received
// (or cancelled at any pre-receive step). Terminal at fully_received /
// cancelled.
export const purchaseOrders = pgTable('purchase_order', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  supplierId: text('supplier_id').notNull(),
  code: text('code').notNull(),
  status: text('status').notNull().default('draft'),
  orderedAt: timestamp('ordered_at', { withTimezone: true }).defaultNow().notNull(),
  expectedAt: timestamp('expected_at', { withTimezone: true, mode: 'string' }),  // date in DB
  currency: text('currency').notNull().default('IDR'),
  subtotal: moneyColumn('subtotal').notNull().default('0'),
  ppnPct: numeric('ppn_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  ppnAmount: moneyColumn('ppn_amount').notNull().default('0'),
  total: moneyColumn('total').notNull().default('0'),
  notes: text('notes'),
  createdBy: text('created_by').notNull(),
  approvedBy: text('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  cancelledBy: text('cancelled_by'),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: text('cancel_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const purchaseOrderLines = pgTable('purchase_order_line', {
  id: idColumn(),
  purchaseOrderId: text('purchase_order_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  ingredientId: text('ingredient_id').notNull(),
  qtyOrdered: numeric('qty_ordered', { precision: 18, scale: 4 }).notNull(),
  qtyReceived: numeric('qty_received', { precision: 18, scale: 4 }).notNull().default('0'),
  unitCost: moneyColumn('unit_cost').notNull(),
  lineTotal: moneyColumn('line_total').notNull(),
  notes: text('notes')
});
