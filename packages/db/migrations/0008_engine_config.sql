-- ARCHITECTURE.md Gap G — per-tenant per-engine configuration.
-- Each engine declares the typed shape of its config in its module's index.ts;
-- writes are validated against that schema by the api before hitting this table.

CREATE TABLE IF NOT EXISTS tenant_engine_config (
  tenant_id   text         NOT NULL,
  engine_id   text         NOT NULL,
  key         text         NOT NULL,
  value       jsonb        NOT NULL,
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  updated_by  text,
  PRIMARY KEY (tenant_id, engine_id, key)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_engine_config TO kasiros_app;
GRANT SELECT ON tenant_engine_config TO kasiros_analytics;

ALTER TABLE tenant_engine_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_engine_config FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_engine_config;
CREATE POLICY tenant_isolation ON tenant_engine_config
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
