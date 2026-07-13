import {
  pgTable,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  primaryKey,
  customType
} from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

const textArray = customType<{ data: string[]; notNull: true; default: true }>({
  dataType() {
    return 'text[]';
  }
});

// ─── Warehouse ───────────────────────────────────────────────────────────
export const warehouses = pgTable('warehouse', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  storageType: text('storage_type').notNull().default('ambient'),
  minTempC: numeric('min_temp_c', { precision: 5, scale: 1 }),
  maxTempC: numeric('max_temp_c', { precision: 5, scale: 1 }),
  capacityL: numeric('capacity_l', { precision: 12, scale: 2 }),
  picUserId: text('pic_user_id'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Ingredient ─────────────────────────────────────────────────────────
export const ingredientCategories = pgTable('ingredient_category', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  parentId: text('parent_id'),
  name: text('name').notNull()
});

export const ingredients = pgTable('ingredient', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  nameAlias: text('name_alias'),
  categoryId: text('category_id'),
  stockUnitId: text('stock_unit_id').notNull(),
  purchaseUnitId: text('purchase_unit_id'),
  conversionFactor: numeric('conversion_factor', { precision: 18, scale: 6 }).notNull().default('1'),
  defaultWarehouseId: text('default_warehouse_id'),
  shelfLifeDays: integer('shelf_life_days'),
  storageCondition: text('storage_condition'),
  fefoEnabled: boolean('fefo_enabled').notNull().default(true),
  minStock: numeric('min_stock', { precision: 18, scale: 4 }).notNull().default('0'),
  maxStock: numeric('max_stock', { precision: 18, scale: 4 }),
  reorderPoint: numeric('reorder_point', { precision: 18, scale: 4 }),
  reorderQty: numeric('reorder_qty', { precision: 18, scale: 4 }),
  safetyStock: numeric('safety_stock', { precision: 18, scale: 4 }).notNull().default('0'),
  latestBuyPrice: moneyColumn('latest_buy_price'),
  weightedAvgCost: moneyColumn('weighted_avg_cost'),
  tags: textArray('tags').notNull().default([]),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

// ─── Stock movement (append-only) ───────────────────────────────────────
export const stockMovements = pgTable('stock_movement', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  outletId: text('outlet_id').notNull(),
  warehouseId: text('warehouse_id').notNull(),
  ingredientId: text('ingredient_id').notNull(),
  movementType: text('movement_type').notNull(),
  qtyChange: numeric('qty_change', { precision: 18, scale: 4 }).notNull(),
  unitId: text('unit_id').notNull(),
  unitCost: moneyColumn('unit_cost'),
  totalCost: moneyColumn('total_cost'),
  referenceType: text('reference_type').notNull(),
  referenceId: text('reference_id'),
  performedBy: text('performed_by').notNull(),
  approvedBy: text('approved_by'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  notes: text('notes')
});

// ─── Materialized balance ───────────────────────────────────────────────
export const ingredientWarehouseBalances = pgTable(
  'ingredient_warehouse_balance',
  {
    tenantId: text('tenant_id').notNull(),
    ingredientId: text('ingredient_id').notNull(),
    warehouseId: text('warehouse_id').notNull(),
    qtyOnHand: numeric('qty_on_hand', { precision: 18, scale: 4 }).notNull().default('0'),
    qtyReserved: numeric('qty_reserved', { precision: 18, scale: 4 }).notNull().default('0'),
    lastMovementAt: timestamp('last_movement_at', { withTimezone: true })
  },
  (t) => ({
    pk: primaryKey({ columns: [t.ingredientId, t.warehouseId] })
  })
);

// ─── Recipe (single-level) ──────────────────────────────────────────────
export const recipes = pgTable('recipe', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  productId: text('product_id'),
  variantId: text('variant_id'),
  yieldQty: numeric('yield_qty', { precision: 12, scale: 4 }).notNull().default('1'),
  yieldUnitId: text('yield_unit_id').notNull(),
  status: text('status').notNull().default('active'),
  version: integer('version').notNull().default(1),
  effectiveFrom: timestamp('effective_from', { withTimezone: true }).defaultNow().notNull(),
  effectiveTo: timestamp('effective_to', { withTimezone: true }),
  notes: text('notes'),
  createdBy: text('created_by').notNull(),
  approvedBy: text('approved_by')
});

export const recipeIngredients = pgTable('recipe_ingredient', {
  id: idColumn(),
  recipeId: text('recipe_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  ingredientId: text('ingredient_id').notNull(),
  qty: numeric('qty', { precision: 18, scale: 4 }).notNull(),
  unitId: text('unit_id').notNull(),
  wasteFactorPct: numeric('waste_factor_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  isOptional: boolean('is_optional').notNull().default(false),
  altIngredientId: text('alt_ingredient_id'),
  notes: text('notes')
});

// ─── Goods Receipt (§8.6 / §10.2) — receive stock at cost, no PO/batch ────
export const goodsReceipts = pgTable('goods_receipt', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  referenceNo: text('reference_no'),
  supplierName: text('supplier_name'),
  supplierId: text('supplier_id'),                                  // procurement.supplier FK (nullable)
  purchaseOrderId: text('purchase_order_id'),                       // procurement.purchase_order FK (nullable)
  terms: text('terms').notNull().default('cod'),                    // 'cod' | 'net'
  subtotal: moneyColumn('subtotal').notNull(),
  ppnAmount: moneyColumn('ppn_amount').notNull().default('0'),
  total: moneyColumn('total').notNull(),
  journalId: text('journal_id'),
  notes: text('notes'),
  receivedBy: text('received_by').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const goodsReceiptLines = pgTable('goods_receipt_line', {
  id: idColumn(),
  goodsReceiptId: text('goods_receipt_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  ingredientId: text('ingredient_id').notNull(),
  warehouseId: text('warehouse_id').notNull(),
  qty: numeric('qty', { precision: 18, scale: 4 }).notNull(),
  unitCost: moneyColumn('unit_cost').notNull(),
  lineTotal: moneyColumn('line_total').notNull(),
  movementId: text('movement_id'),
  purchaseOrderLineId: text('purchase_order_line_id')               // procurement 3-way link (nullable)
});

// ─── Batches + FEFO alloc ledger (§8.4) ──────────────────────────────────
export const batches = pgTable('batch', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  ingredientId: text('ingredient_id').notNull(),
  warehouseId: text('warehouse_id').notNull(),
  goodsReceiptLineId: text('goods_receipt_line_id'),
  batchNo: text('batch_no').notNull(),
  supplierLotNo: text('supplier_lot_no'),
  manufacturingDate: text('manufacturing_date'),                    // YYYY-MM-DD
  expiryDate: text('expiry_date'),                                  // YYYY-MM-DD
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  qtyReceived: numeric('qty_received', { precision: 18, scale: 4 }).notNull(),
  qtyRemaining: numeric('qty_remaining', { precision: 18, scale: 4 }).notNull(),
  unitCost: numeric('unit_cost', { precision: 18, scale: 4 }).notNull(),
  status: text('status').notNull().default('active'),               // active|recalled|disposed|depleted
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const stockMovementBatchAllocs = pgTable('stock_movement_batch_alloc', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  stockMovementId: text('stock_movement_id').notNull(),
  batchId: text('batch_id').notNull(),
  qty: numeric('qty', { precision: 18, scale: 4 }).notNull(),       // negative = consumed; positive = returned
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Stock Opname (§10.4) — count session → variance adjustment ──────────
export const opnameSessions = pgTable('opname_session', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  warehouseId: text('warehouse_id').notNull(),
  status: text('status').notNull().default('open'),                 // open|counting|committed|cancelled
  varianceValue: moneyColumn('variance_value').notNull().default('0'),
  journalId: text('journal_id'),
  notes: text('notes'),
  openedBy: text('opened_by').notNull(),
  openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
  committedBy: text('committed_by'),
  committedAt: timestamp('committed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const opnameLines = pgTable('opname_line', {
  id: idColumn(),
  sessionId: text('session_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  ingredientId: text('ingredient_id').notNull(),
  qtySystem: numeric('qty_system', { precision: 18, scale: 4 }).notNull(),
  qtyCounted: numeric('qty_counted', { precision: 18, scale: 4 }),
  variance: numeric('variance', { precision: 18, scale: 4 }),
  unitCost: moneyColumn('unit_cost').notNull().default('0'),
  movementId: text('movement_id')
});
