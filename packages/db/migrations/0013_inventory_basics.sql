-- TECHNICAL_DESIGN §8.3 (subset for Sprint 4 — Inventory basics).
-- Skipped this sprint, added in Sprint 8: batches, FEFO allocs, opname, transfers,
-- waste log, intermediate products, production orders, multi-level BOM.

-- ─── Warehouse ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS warehouse (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  outlet_id     text NOT NULL,                                        -- FK added when outlet table lands in Sprint 5
  code          text NOT NULL,
  name          text NOT NULL,
  storage_type  text NOT NULL DEFAULT 'ambient',
  min_temp_c    numeric(5,1),
  max_temp_c    numeric(5,1),
  capacity_l    numeric(12,2),
  pic_user_id   text,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_outlet_code ON warehouse (tenant_id, outlet_id, code);

-- ─── Ingredient ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ingredient_category (
  id        text PRIMARY KEY,
  tenant_id text NOT NULL,
  parent_id text REFERENCES ingredient_category(id),
  name      text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ingredient_category_unique
  ON ingredient_category (tenant_id, COALESCE(parent_id, ''), name);

CREATE TABLE IF NOT EXISTS ingredient (
  id                   text PRIMARY KEY,
  tenant_id            text NOT NULL,
  sku                  text NOT NULL,
  name                 text NOT NULL,
  name_alias           text,
  category_id          text REFERENCES ingredient_category(id),
  stock_unit_id        text NOT NULL REFERENCES unit(id),
  purchase_unit_id     text REFERENCES unit(id),
  conversion_factor    numeric(18,6) NOT NULL DEFAULT 1,
  default_warehouse_id text REFERENCES warehouse(id),
  shelf_life_days      int,
  storage_condition    text,
  fefo_enabled         boolean NOT NULL DEFAULT true,
  min_stock            numeric(18,4) NOT NULL DEFAULT 0,
  max_stock            numeric(18,4),
  reorder_point        numeric(18,4),
  reorder_qty          numeric(18,4),
  safety_stock         numeric(18,4) NOT NULL DEFAULT 0,
  latest_buy_price     numeric(18,4),
  weighted_avg_cost    numeric(18,4),
  tags                 text[] NOT NULL DEFAULT '{}',
  status               text NOT NULL DEFAULT 'active',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ingredient_tenant_sku ON ingredient (tenant_id, sku) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ingredient_category_lookup ON ingredient (tenant_id, category_id);

-- ─── Stock movement (append-only ledger) ─────────────────────────────────
-- Sprint 8 will add batch_alloc rows and hash_prev/hash columns. For now this
-- is a flat ledger; reconciliation rebuilds balances from it.
CREATE TABLE IF NOT EXISTS stock_movement (
  id              text         PRIMARY KEY,
  tenant_id       text         NOT NULL,
  outlet_id       text         NOT NULL,
  warehouse_id    text         NOT NULL REFERENCES warehouse(id),
  ingredient_id   text         NOT NULL REFERENCES ingredient(id),
  movement_type   text         NOT NULL,
  qty_change      numeric(18,4) NOT NULL,                              -- signed: + IN, - OUT
  unit_id         text         NOT NULL REFERENCES unit(id),
  unit_cost       numeric(18,4),
  total_cost      numeric(18,4),
  reference_type  text         NOT NULL,
  reference_id    text,
  performed_by    text         NOT NULL,
  approved_by     text,
  occurred_at     timestamptz  NOT NULL DEFAULT now(),
  notes           text
);
CREATE INDEX IF NOT EXISTS stock_movement_ingredient_time
  ON stock_movement (tenant_id, ingredient_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS stock_movement_reference
  ON stock_movement (reference_type, reference_id);

-- ─── Materialized balance ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ingredient_warehouse_balance (
  tenant_id        text NOT NULL,
  ingredient_id    text NOT NULL REFERENCES ingredient(id),
  warehouse_id     text NOT NULL REFERENCES warehouse(id),
  qty_on_hand      numeric(18,4) NOT NULL DEFAULT 0,
  qty_reserved     numeric(18,4) NOT NULL DEFAULT 0,
  last_movement_at timestamptz,
  PRIMARY KEY (ingredient_id, warehouse_id)
);
CREATE INDEX IF NOT EXISTS iwb_low_stock
  ON ingredient_warehouse_balance (tenant_id, ingredient_id)
  WHERE qty_on_hand < 0 OR qty_reserved > qty_on_hand;

-- ─── Recipe (single-level for Sprint 4) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS recipe (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  product_id      text REFERENCES product(id),
  variant_id      text,                                                -- FK added when needed
  yield_qty       numeric(12,4) NOT NULL DEFAULT 1,
  yield_unit_id   text NOT NULL REFERENCES unit(id),
  status          text NOT NULL DEFAULT 'active',
  version         int NOT NULL DEFAULT 1,
  effective_from  timestamptz NOT NULL DEFAULT now(),
  effective_to    timestamptz,
  notes           text,
  created_by      text NOT NULL,
  approved_by     text,
  CHECK (product_id IS NOT NULL OR variant_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS recipe_target
  ON recipe (tenant_id, product_id, variant_id) WHERE status = 'active' AND effective_to IS NULL;

CREATE TABLE IF NOT EXISTS recipe_ingredient (
  id                  text PRIMARY KEY,
  recipe_id           text NOT NULL REFERENCES recipe(id) ON DELETE CASCADE,
  tenant_id           text NOT NULL,
  ingredient_id       text NOT NULL REFERENCES ingredient(id),
  qty                 numeric(18,4) NOT NULL,
  unit_id             text NOT NULL REFERENCES unit(id),
  waste_factor_pct    numeric(5,2) NOT NULL DEFAULT 0,
  is_optional         boolean NOT NULL DEFAULT false,
  alt_ingredient_id   text REFERENCES ingredient(id),
  notes               text
);
CREATE INDEX IF NOT EXISTS recipe_ingredient_recipe ON recipe_ingredient (recipe_id);

-- ─── Grants ─────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON
  warehouse, ingredient_category, ingredient, ingredient_warehouse_balance,
  recipe, recipe_ingredient
TO kasiros_app;

-- stock_movement is append-only at the application role level (TECHNICAL_DESIGN §8).
GRANT SELECT, INSERT ON stock_movement TO kasiros_app;
REVOKE UPDATE, DELETE ON stock_movement FROM kasiros_app;

GRANT SELECT ON
  warehouse, ingredient_category, ingredient, stock_movement,
  ingredient_warehouse_balance, recipe, recipe_ingredient
TO kasiros_analytics;

-- ─── RLS ────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOR t IN VALUES
    ('warehouse'), ('ingredient_category'), ('ingredient'), ('stock_movement'),
    ('ingredient_warehouse_balance'), ('recipe'), ('recipe_ingredient')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE  ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      t
    );
  END LOOP;
END $$;

-- ─── Reconciliation function ────────────────────────────────────────────
-- Rebuilds ingredient_warehouse_balance for one tenant from the movement ledger.
-- Called on-demand by an admin endpoint, or by a scheduled cron once we have one.
-- TECHNICAL_DESIGN §8.9 — ledger is the source of truth; balance is materialized.
CREATE OR REPLACE FUNCTION inventory_rebuild_balance(p_tenant_id text) RETURNS void AS $$
BEGIN
  DELETE FROM ingredient_warehouse_balance WHERE tenant_id = p_tenant_id;

  INSERT INTO ingredient_warehouse_balance
    (tenant_id, ingredient_id, warehouse_id, qty_on_hand, qty_reserved, last_movement_at)
  SELECT
    p_tenant_id,
    ingredient_id,
    warehouse_id,
    SUM(qty_change),
    0,
    MAX(occurred_at)
  FROM stock_movement
  WHERE tenant_id = p_tenant_id
  GROUP BY ingredient_id, warehouse_id;
END $$ LANGUAGE plpgsql;
