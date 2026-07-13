-- ARCHITECTURE.md Gap D — DB-backed user management.
--
-- D4 (locked): server reads roles + outlet scopes from `tenant_user_role` /
-- `tenant_user_outlet_scope` on every authed request (Redis-cached). The JWT
-- carries roles too, but only as a hint — and only for the very first bootstrap
-- request that creates the OWNER user record. After that, DB is authoritative,
-- so role revocations take effect immediately.

CREATE TABLE IF NOT EXISTS tenant_user (
  id             text         PRIMARY KEY,
  tenant_id      text         NOT NULL,
  external_id    text         NOT NULL,                -- Firebase UID / JWT sub
  email          text,
  display_name   text,
  status         text         NOT NULL DEFAULT 'active', -- 'invited' | 'active' | 'disabled'
  mfa_enrolled   boolean      NOT NULL DEFAULT false,
  invited_by     text,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  last_login_at  timestamptz,
  UNIQUE (tenant_id, external_id)
);

CREATE INDEX IF NOT EXISTS tenant_user_external_lookup ON tenant_user (tenant_id, external_id);

CREATE TABLE IF NOT EXISTS tenant_user_role (
  tenant_id       text  NOT NULL,
  tenant_user_id  text  NOT NULL REFERENCES tenant_user(id) ON DELETE CASCADE,
  role            text  NOT NULL,
  PRIMARY KEY (tenant_user_id, role)
);

CREATE INDEX IF NOT EXISTS tenant_user_role_by_tenant ON tenant_user_role (tenant_id, tenant_user_id);

CREATE TABLE IF NOT EXISTS tenant_user_outlet_scope (
  tenant_id       text  NOT NULL,
  tenant_user_id  text  NOT NULL REFERENCES tenant_user(id) ON DELETE CASCADE,
  outlet_id       text  NOT NULL,
  PRIMARY KEY (tenant_user_id, outlet_id)
);

CREATE INDEX IF NOT EXISTS tenant_user_outlet_by_tenant ON tenant_user_outlet_scope (tenant_id, tenant_user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_user, tenant_user_role, tenant_user_outlet_scope TO kasiros_app;
GRANT SELECT ON tenant_user, tenant_user_role, tenant_user_outlet_scope TO kasiros_analytics;

-- RLS — tenant_id pinned to current_setting on all three tables.
ALTER TABLE tenant_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_user FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_user;
CREATE POLICY tenant_isolation ON tenant_user
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE tenant_user_role ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_user_role FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_user_role;
CREATE POLICY tenant_isolation ON tenant_user_role
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE tenant_user_outlet_scope ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_user_outlet_scope FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_user_outlet_scope;
CREATE POLICY tenant_isolation ON tenant_user_outlet_scope
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
