-- TECHNICAL_DESIGN §6.3 — Outlet (POS Core).
-- Sprint 5 subset of the full outlet table; table_layout / restaurant_table /
-- order_session are deferred to Sprint 6 (offline-first POS).

CREATE TABLE IF NOT EXISTS outlet (
  id                  text         PRIMARY KEY,
  tenant_id           text         NOT NULL,
  code                text         NOT NULL,
  name                text         NOT NULL,
  timezone            text         NOT NULL DEFAULT 'Asia/Jakarta',
  fiscal_day_cutoff   time         NOT NULL DEFAULT '00:00',
  default_tax_rate    numeric(5,2) NOT NULL DEFAULT 11.00,
  service_charge_pct  numeric(5,2)          DEFAULT 0,
  rounding_strategy   text                  DEFAULT NULL,                -- '100' | '500' | NULL
  rounding_direction  text                  DEFAULT 'down',
  currency            text         NOT NULL DEFAULT 'IDR',
  status              text         NOT NULL DEFAULT 'active',
  config              jsonb        NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now(),
  deleted_at          timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS outlet_tenant_code ON outlet (tenant_id, code) WHERE deleted_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON outlet TO kasiros_app;
GRANT SELECT ON outlet TO kasiros_analytics;

ALTER TABLE outlet ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlet FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outlet;
CREATE POLICY tenant_isolation ON outlet
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
