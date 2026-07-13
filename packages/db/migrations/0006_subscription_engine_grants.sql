-- ARCHITECTURE.md Gap A — per-tenant subscription + per-engine grants.
--
-- D1 (locked): DB grants per-engine; tiers ('starter' | 'pro' | 'enterprise' | 'custom')
-- are presets in the price book that map to grant bundles, never schema constraints.

CREATE TABLE IF NOT EXISTS tenant_subscription (
  tenant_id           text         PRIMARY KEY,
  plan_id             text         NOT NULL DEFAULT 'starter',
  status              text         NOT NULL DEFAULT 'active',  -- 'trial' | 'active' | 'past_due' | 'canceled'
  trial_ends_at       timestamptz,
  current_period_end  timestamptz,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_engine_grant (
  tenant_id    text         NOT NULL,
  engine_id    text         NOT NULL,            -- 'master' | 'pos' | 'inventory' | 'finance' | 'crm' | …
  status       text         NOT NULL DEFAULT 'active',  -- 'active' | 'grace' | 'disabled'
  config       jsonb        NOT NULL DEFAULT '{}'::jsonb,
  enabled_at   timestamptz  NOT NULL DEFAULT now(),
  disabled_at  timestamptz,
  PRIMARY KEY (tenant_id, engine_id)
);

CREATE INDEX IF NOT EXISTS tenant_engine_grant_active
  ON tenant_engine_grant (tenant_id)
  WHERE status = 'active';

GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_subscription, tenant_engine_grant TO kasiros_app;
GRANT SELECT ON tenant_subscription, tenant_engine_grant TO kasiros_analytics;

-- RLS: a tenant sees only its own subscription + its own grants.
ALTER TABLE tenant_subscription ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_subscription FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_subscription;
CREATE POLICY tenant_isolation ON tenant_subscription
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE tenant_engine_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_engine_grant FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenant_engine_grant;
CREATE POLICY tenant_isolation ON tenant_engine_grant
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
