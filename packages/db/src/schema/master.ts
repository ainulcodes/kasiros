import {
  pgTable,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  primaryKey
} from 'drizzle-orm/pg-core';
import { idColumn } from '@kasiros/ids';
import { moneyColumn } from '@kasiros/money';

// ─── Hierarchy ─────────────────────────────────────────────────────────────

export const departments = pgTable('department', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

export const categories = pgTable('category', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  departmentId: text('department_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

export const subcategories = pgTable('subcategory', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  categoryId: text('category_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});

// ─── Units & Tax ───────────────────────────────────────────────────────────

export const units = pgTable('unit', {
  id: text('id').primaryKey(),                     // explicit (system rows have stable ids)
  tenantId: text('tenant_id'),                     // NULL → system preset, readable by all tenants
  code: text('code').notNull(),
  name: text('name').notNull(),
  baseUnit: text('base_unit'),
  baseFactor: numeric('base_factor', { precision: 18, scale: 6 }),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const taxClasses = pgTable('tax_class', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  rate: numeric('rate', { precision: 5, scale: 2 }).notNull(),
  isInclusive: boolean('is_inclusive').notNull().default(true),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// ─── Variants ──────────────────────────────────────────────────────────────

export const productAttributeGroups = pgTable('product_attribute_group', {
  id: idColumn(),
  productId: text('product_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  isRequired: boolean('is_required').notNull().default(true),
  isMultiSelect: boolean('is_multi_select').notNull().default(false),
  minSelection: integer('min_selection').notNull().default(0),
  maxSelection: integer('max_selection'),
  defaultValueId: text('default_value_id'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const productAttributeValues = pgTable('product_attribute_value', {
  id: idColumn(),
  groupId: text('group_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  priceModifier: moneyColumn('price_modifier').notNull().default('0'),
  isDefault: boolean('is_default').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const productVariants = pgTable('product_variant', {
  id: idColumn(),
  productId: text('product_id').notNull(),
  tenantId: text('tenant_id').notNull(),
  sku: text('sku').notNull(),
  barcode: text('barcode'),
  name: text('name').notNull(),
  priceOverride: moneyColumn('price_override'),
  hppOverride: moneyColumn('hpp_override'),
  weightG: numeric('weight_g', { precision: 12, scale: 2 }),
  stockTrack: boolean('stock_track').notNull().default(false),
  status: text('status').notNull().default('active'),
  sortOrder: integer('sort_order').notNull().default(0),
  attrSignature: text('attr_signature'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const variantAttributeValues = pgTable(
  'variant_attribute_value',
  {
    variantId: text('variant_id').notNull(),
    valueId: text('value_id').notNull(),
    tenantId: text('tenant_id').notNull()
  },
  (t) => ({
    pk: primaryKey({ columns: [t.variantId, t.valueId] })
  })
);

// ─── Customer master ─────────────────────────────────────────────────────
// Used for e-Faktur NPWP/NAMA capture (TECHNICAL_DESIGN §9.9), refund
// attribution, and as the seed for future loyalty/CRM features.
export const customers = pgTable('customer', {
  id: idColumn(),
  tenantId: text('tenant_id').notNull(),
  code: text('code'),
  name: text('name').notNull(),
  npwp: text('npwp'),                                              // 15-digit legacy or 16-digit NIK-as-NPWP
  isPkp: boolean('is_pkp').notNull().default(false),
  address: text('address'),                                        // ALAMAT_LENGKAP for e-Faktur
  phone: text('phone'),
  email: text('email'),
  notes: text('notes'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
});
