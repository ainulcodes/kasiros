-- TECHNICAL_DESIGN §7.3 — Master product table upgraded to the design schema.
--
-- This DROPS the previous Phase-0 stub `product` table and recreates it. We have
-- no production data yet (only smoke-test rows scoped to ephemeral tenants), so a
-- destructive migration is safe here. From Phase-1 onward, product schema
-- changes follow expand-contract per TECHNICAL_DESIGN §5.1.

DROP TABLE IF EXISTS product CASCADE;

CREATE TABLE product (
  id                 text PRIMARY KEY,
  tenant_id          text NOT NULL,
  sku                text NOT NULL,
  barcode            text,
  plu_code           text,
  name               text NOT NULL,
  name_alias         text,
  name_en            text,
  short_description  text,
  description        text,
  department_id      text NOT NULL REFERENCES department(id),
  category_id        text NOT NULL REFERENCES category(id),
  subcategory_id     text REFERENCES subcategory(id),
  tax_class_id       text REFERENCES tax_class(id),
  default_unit_id    text NOT NULL REFERENCES unit(id),
  production_unit_id text REFERENCES unit(id),
  conversion_factor  numeric(18,6) NOT NULL DEFAULT 1,
  preparation_time_min int,
  base_price         numeric(18,4) NOT NULL,
  hpp_manual         numeric(18,4),
  hpp_auto           numeric(18,4),
  member_price       numeric(18,4),
  status             text NOT NULL DEFAULT 'active',
  out_of_stock_behavior text NOT NULL DEFAULT 'show_unavailable',
  display_color      text,
  emoji              text,
  sort_order         int NOT NULL DEFAULT 0,
  slug               text,
  is_featured        boolean NOT NULL DEFAULT false,
  tags               text[] NOT NULL DEFAULT '{}',
  internal_notes     text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  search_vector      tsvector
);

CREATE UNIQUE INDEX product_tenant_sku ON product (tenant_id, sku) WHERE deleted_at IS NULL;
CREATE INDEX product_tenant_active ON product (tenant_id, status) WHERE deleted_at IS NULL;
CREATE INDEX product_dept ON product (tenant_id, department_id) WHERE deleted_at IS NULL;
CREATE INDEX product_cat ON product (tenant_id, category_id) WHERE deleted_at IS NULL;
CREATE INDEX product_barcode ON product (tenant_id, barcode) WHERE barcode IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX product_search ON product USING GIN (search_vector);

CREATE OR REPLACE FUNCTION product_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('simple', coalesce(NEW.name,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.name_alias,'')), 'B') ||
    setweight(to_tsvector('simple', coalesce(NEW.sku,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.barcode,'')), 'A') ||
    setweight(to_tsvector('simple', array_to_string(coalesce(NEW.tags, '{}'), ' ')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS product_search_update ON product;
CREATE TRIGGER product_search_update BEFORE INSERT OR UPDATE ON product
  FOR EACH ROW EXECUTE FUNCTION product_search_trigger();

GRANT SELECT, INSERT, UPDATE, DELETE ON product TO kasiros_app;
GRANT SELECT ON product TO kasiros_analytics;

ALTER TABLE product ENABLE ROW LEVEL SECURITY;
ALTER TABLE product FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON product;
CREATE POLICY tenant_isolation ON product
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
