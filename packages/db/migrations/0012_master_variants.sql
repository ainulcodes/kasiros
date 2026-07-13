-- TECHNICAL_DESIGN §7.3, §7.5 — Pre-materialized variants with combinatorial
-- uniqueness enforced via deterministic `attr_signature`.
--
-- Hard cap of 256 variants per product is enforced at the api layer (variant
-- generator endpoint) per §7.1.

CREATE TABLE IF NOT EXISTS product_attribute_group (
  id               text PRIMARY KEY,
  product_id       text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  tenant_id        text NOT NULL,
  name             text NOT NULL,
  is_required      boolean NOT NULL DEFAULT true,
  is_multi_select  boolean NOT NULL DEFAULT false,
  min_selection    int NOT NULL DEFAULT 0,
  max_selection    int,
  default_value_id text,
  sort_order       int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS attribute_group_product ON product_attribute_group (product_id);

CREATE TABLE IF NOT EXISTS product_attribute_value (
  id              text PRIMARY KEY,
  group_id        text NOT NULL REFERENCES product_attribute_group(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  name            text NOT NULL,
  price_modifier  numeric(18,4) NOT NULL DEFAULT 0,
  is_default      boolean NOT NULL DEFAULT false,
  sort_order      int NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS attribute_value_group ON product_attribute_value (group_id);

CREATE TABLE IF NOT EXISTS product_variant (
  id              text PRIMARY KEY,
  product_id      text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  sku             text NOT NULL,
  barcode         text,
  name            text NOT NULL,
  price_override  numeric(18,4),
  hpp_override    numeric(18,4),
  weight_g        numeric(12,2),
  stock_track     boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'active',
  sort_order      int NOT NULL DEFAULT 0,
  attr_signature  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS variant_unique_sku
  ON product_variant (tenant_id, sku);
CREATE UNIQUE INDEX IF NOT EXISTS variant_unique_combo
  ON product_variant (product_id, attr_signature) WHERE attr_signature IS NOT NULL;
CREATE INDEX IF NOT EXISTS variant_product ON product_variant (product_id);

CREATE TABLE IF NOT EXISTS variant_attribute_value (
  variant_id text NOT NULL REFERENCES product_variant(id) ON DELETE CASCADE,
  value_id   text NOT NULL REFERENCES product_attribute_value(id),
  tenant_id  text NOT NULL,
  PRIMARY KEY (variant_id, value_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON
  product_attribute_group, product_attribute_value, product_variant, variant_attribute_value
TO kasiros_app;

GRANT SELECT ON
  product_attribute_group, product_attribute_value, product_variant, variant_attribute_value
TO kasiros_analytics;

ALTER TABLE product_attribute_group  ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_attribute_group  FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON product_attribute_group;
CREATE POLICY tenant_isolation ON product_attribute_group
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE product_attribute_value  ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_attribute_value  FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON product_attribute_value;
CREATE POLICY tenant_isolation ON product_attribute_value
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE product_variant ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_variant FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON product_variant;
CREATE POLICY tenant_isolation ON product_variant
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE variant_attribute_value ENABLE ROW LEVEL SECURITY;
ALTER TABLE variant_attribute_value FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON variant_attribute_value;
CREATE POLICY tenant_isolation ON variant_attribute_value
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
