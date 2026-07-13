-- Customer master table — minimal scope to unblock e-Faktur NPWP/NAMA columns
-- and refund/loyalty attribution. Soft-delete via deleted_at because past
-- transactions reference these rows (pos_transaction.customer_id).

-- pg_trgm enables case-insensitive substring search on `name` via a GIN index.
-- Cheap to enable (Postgres ships with it).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS customer (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  code            text,                                                    -- optional internal short code
  name            text NOT NULL,
  npwp            text,                                                    -- 15-digit legacy or 16-digit (NIK-as-NPWP, post-2024)
  is_pkp          boolean NOT NULL DEFAULT false,                          -- registered PKP for e-Faktur
  address         text,                                                    -- alamat lengkap for e-Faktur ALAMAT_LENGKAP
  phone           text,
  email           text,
  notes           text,
  status          text NOT NULL DEFAULT 'active',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  -- Uniqueness scoped to live rows so soft-deleted codes/npwps can be reused.
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS customer_tenant     ON customer (tenant_id);
CREATE INDEX IF NOT EXISTS customer_tenant_npwp ON customer (tenant_id, npwp) WHERE npwp IS NOT NULL;
CREATE INDEX IF NOT EXISTS customer_name_trgm  ON customer USING gin (lower(name) gin_trgm_ops);

GRANT SELECT, INSERT, UPDATE ON customer TO kasiros_app;
REVOKE DELETE ON customer FROM kasiros_app;
GRANT SELECT ON customer TO kasiros_analytics;

ALTER TABLE customer ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON customer;
CREATE POLICY tenant_isolation ON customer
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
