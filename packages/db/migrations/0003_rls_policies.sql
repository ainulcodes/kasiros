-- TECHNICAL_DESIGN §2.1: app connects as kasiros_app (no BYPASSRLS, no SUPERUSER).
-- Every tenant-scoped table has FORCE RLS + a policy keyed on current_setting('app.tenant_id').
-- Migrations run as a superuser, which bypasses RLS by default.

-- Password strong enough to satisfy managed Postgres (e.g. Neon control-plane
-- password policy). Local dev docker-compose + .env must use the same value.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'kasiros_app') THEN
    CREATE ROLE kasiros_app LOGIN PASSWORD 'KasirosApp_Dev_2024!Managed'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO kasiros_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenants,
  product,
  event_outbox,
  idempotency_records,
  audit_log
TO kasiros_app;

-- Audit log is append-only at the application role level. Verification job runs as kasiros_analytics later.
REVOKE UPDATE, DELETE ON audit_log FROM kasiros_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kasiros_app;

-- tenants is special: a tenant only sees its own row (id == tenant_id by convention).
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self ON tenants;
CREATE POLICY tenant_self ON tenants
  USING      (id = current_setting('app.tenant_id', true))
  WITH CHECK (id = current_setting('app.tenant_id', true));

ALTER TABLE product ENABLE ROW LEVEL SECURITY;
ALTER TABLE product FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON product;
CREATE POLICY tenant_isolation ON product
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_outbox FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON event_outbox;
CREATE POLICY tenant_isolation ON event_outbox
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE idempotency_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_records FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON idempotency_records;
CREATE POLICY tenant_isolation ON idempotency_records
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audit_log;
CREATE POLICY tenant_isolation ON audit_log
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
