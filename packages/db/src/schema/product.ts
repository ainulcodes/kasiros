import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  numeric,
  customType
} from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

// `tsvector` and `text[]` are domain-specific Postgres types not in Drizzle's
// core surface; use customType to round-trip them through the driver.
const tsvector = customType<{ data: string; notNull: false; default: false }>({
  dataType() {
    return 'tsvector';
  }
});

const textArray = customType<{ data: string[]; notNull: true; default: true }>({
  dataType() {
    return 'text[]';
  }
});

export const products = pgTable('product', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  sku: text('sku').notNull(),
  barcode: text('barcode'),
  pluCode: text('plu_code'),
  name: text('name').notNull(),
  nameAlias: text('name_alias'),
  nameEn: text('name_en'),
  shortDescription: text('short_description'),
  description: text('description'),
  departmentId: text('department_id').notNull(),
  categoryId: text('category_id').notNull(),
  subcategoryId: text('subcategory_id'),
  taxClassId: text('tax_class_id'),
  defaultUnitId: text('default_unit_id').notNull(),
  productionUnitId: text('production_unit_id'),
  conversionFactor: numeric('conversion_factor', { precision: 18, scale: 6 }).notNull().default('1'),
  preparationTimeMin: integer('preparation_time_min'),
  basePrice: moneyColumn('base_price').notNull(),
  hppManual: moneyColumn('hpp_manual'),
  hppAuto: moneyColumn('hpp_auto'),
  memberPrice: moneyColumn('member_price'),
  status: text('status').notNull().default('active'),
  outOfStockBehavior: text('out_of_stock_behavior').notNull().default('show_unavailable'),
  displayColor: text('display_color'),
  emoji: text('emoji'),
  sortOrder: integer('sort_order').notNull().default(0),
  slug: text('slug'),
  isFeatured: boolean('is_featured').notNull().default(false),
  tags: textArray('tags').notNull().default([]),
  internalNotes: text('internal_notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  searchVector: tsvector('search_vector')
});
