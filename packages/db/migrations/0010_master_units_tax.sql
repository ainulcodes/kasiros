-- TECHNICAL_DESIGN §7.3 — `unit` and `tax_class`.
-- `unit.tenant_id NULL` denotes a system-wide preset (seeded once during master
-- engine provisioning); tenant-defined units carry their own tenant_id.

CREATE TABLE IF NOT EXISTS unit (
  id           text PRIMARY KEY,
  tenant_id    text,
  code         text NOT NULL,
  name         text NOT NULL,
  base_unit    text,
  base_factor  numeric(18,6),
  is_system    boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS unit_lookup ON unit (tenant_id, code);

CREATE TABLE IF NOT EXISTS tax_class (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL,
  name         text NOT NULL,
  rate         numeric(5,2) NOT NULL,
  is_inclusive boolean NOT NULL DEFAULT true,
  is_default   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_class_default
  ON tax_class (tenant_id) WHERE is_default = true;

GRANT SELECT, INSERT, UPDATE, DELETE ON unit, tax_class TO kasiros_app;
GRANT SELECT ON unit, tax_class TO kasiros_analytics;

-- `unit` is a special case: system presets (tenant_id IS NULL) must be readable
-- by every tenant; tenant-owned rows are RLS-restricted as usual.
ALTER TABLE unit ENABLE ROW LEVEL SECURITY;
ALTER TABLE unit FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_or_system ON unit;
CREATE POLICY tenant_or_system ON unit
  USING      (tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE tax_class ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_class FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tax_class;
CREATE POLICY tenant_isolation ON tax_class
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- Seed system units (idempotent). These are the units PRD §4.2.1 names; tenant
-- units may be added on top.
INSERT INTO unit (id, tenant_id, code, name, base_unit, base_factor, is_system) VALUES
  ('UNIT_SYS_PCS',  NULL, 'pcs',    'Pieces',  NULL, NULL, true),
  ('UNIT_SYS_PORS', NULL, 'porsi',  'Porsi',   NULL, NULL, true),
  ('UNIT_SYS_GLS',  NULL, 'gelas',  'Gelas',   NULL, NULL, true),
  ('UNIT_SYS_KG',   NULL, 'kg',     'Kilogram','g',  1000, true),
  ('UNIT_SYS_G',    NULL, 'g',      'Gram',    'g',  1,    true),
  ('UNIT_SYS_L',    NULL, 'l',      'Liter',   'ml', 1000, true),
  ('UNIT_SYS_ML',   NULL, 'ml',     'Mililiter','ml',1,    true)
ON CONFLICT (id) DO NOTHING;
