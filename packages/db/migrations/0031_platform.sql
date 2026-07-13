-- Platform Management (SaaS) layer.
--
-- This is the SECOND identity layer in KasirOS. The existing layer
-- (tenant_user + tenant_user_role) governs Business Operation — what a
-- merchant's staff can do within their own tenant. This layer governs
-- Platform Operation — what KasirOS staff can do across all tenants
-- (suspend, audit, reset passwords, view system health).
--
-- See ROLES.md "Two-Layer Architecture" for the operator-facing model.
--
-- Key invariants:
--   • Platform identity rides on the SAME `auth_user` row a tenant user has —
--     no parallel identity system. A given email can be both a platform admin
--     AND a tenant OWNER (e.g. you running a demo tenant for sales calls).
--   • Platform tables are tenant-agnostic (no tenant_id) — NO RLS. Access is
--     guarded by the platform permission middleware in the app layer + the
--     SECURITY DEFINER fns below.
--   • platform_audit_log is append-only from the app's role.

-- ── Platform roles catalog ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS platform_role (
  id            text PRIMARY KEY,
  code          text UNIQUE NOT NULL,
  name          text NOT NULL,
  description   text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform_role (id, code, name, description) VALUES
  ('PR_OWNER',    'PLATFORM_OWNER',
    'Platform Owner',
    'Full platform access — manage all tenants, suspend/resume, reset passwords, view audit, grant other platform roles.'),
  ('PR_SUPPORT',  'PLATFORM_SUPPORT',
    'Platform Support',
    'Support staff — view all tenants, reset user passwords, suspend a tenant for non-payment or abuse. Cannot grant platform roles.'),
  ('PR_READONLY', 'PLATFORM_READONLY',
    'Platform Read-only',
    'Read-only access — view tenants and audit logs. No write actions.')
ON CONFLICT (id) DO NOTHING;

-- ── Platform user role assignments ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS platform_user_role (
  user_id       text NOT NULL,
  role_id       text NOT NULL REFERENCES platform_role(id) ON DELETE RESTRICT,
  granted_at    timestamptz NOT NULL DEFAULT now(),
  granted_by    text,                                  -- auth_user.id of the granter; NULL if seeded
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS platform_user_role_by_user ON platform_user_role (user_id);

-- ── Platform audit log (immutable from app) ────────────────────────────
CREATE TABLE IF NOT EXISTS platform_audit_log (
  id            text PRIMARY KEY,
  actor_user_id text NOT NULL,                         -- auth_user.id
  actor_email   text,                                  -- snapshot for forensic readability
  action        text NOT NULL,                         -- 'tenant.suspend' | 'tenant.resume' | 'user.reset_password' | 'platform.login' | 'tenant.view' | etc.
  target_type   text,                                  -- 'tenant' | 'auth_user' | 'platform_user'
  target_id     text,
  metadata      jsonb,                                 -- free-form details (reason, IP, before/after)
  ip            text,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_audit_by_actor  ON platform_audit_log (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_audit_by_target ON platform_audit_log (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_audit_by_action ON platform_audit_log (action, created_at DESC);

-- ── Tenant status (suspension flag) ────────────────────────────────────
-- 'active'     = normal
-- 'suspended'  = login allowed, engine routes return 403 TENANT_SUSPENDED
-- 'archived'   = tenant is gone for business; treat as suspended + hidden
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'archived'));
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS suspended_at   timestamptz;
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS suspended_by   text;
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS suspend_reason text;

CREATE INDEX IF NOT EXISTS tenants_status ON tenants (status) WHERE status <> 'active';

-- ── Grants ─────────────────────────────────────────────────────────────
GRANT SELECT, INSERT          ON platform_role        TO kasiros_app;
REVOKE UPDATE, DELETE         ON platform_role        FROM kasiros_app;

GRANT SELECT, INSERT, DELETE  ON platform_user_role   TO kasiros_app;
REVOKE UPDATE                 ON platform_user_role   FROM kasiros_app;

-- Audit log is append-only from the app — once written, never edited.
GRANT SELECT, INSERT          ON platform_audit_log   TO kasiros_app;
REVOKE UPDATE, DELETE         ON platform_audit_log   FROM kasiros_app;

GRANT SELECT ON platform_role, platform_user_role, platform_audit_log TO kasiros_analytics;

-- ── SECURITY DEFINER lookup fns ────────────────────────────────────────
-- These are the ONLY surfaces through which the app's kasiros_app role can
-- read cross-tenant data. Each function is narrow + audited at the API layer.

-- 1. Platform role lookup — answers "what platform roles does this user have?"
CREATE OR REPLACE FUNCTION platform_roles_for_user(p_user_id text)
RETURNS TABLE (role_id text, role_code text, role_name text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT pr.id, pr.code, pr.name
  FROM platform_user_role pur
  JOIN platform_role pr ON pr.id = pur.role_id
  WHERE pur.user_id = p_user_id;
$$;

-- 2. Cross-tenant tenant list with member counts + plan + status.
--    Read-only summary intended for the /platform/tenants list page.
CREATE OR REPLACE FUNCTION platform_list_tenants()
RETURNS TABLE (
  tenant_id     text,
  name          text,
  status        text,
  plan_id       text,
  member_count  bigint,
  created_at    timestamptz,
  suspended_at  timestamptz,
  suspend_reason text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    t.id,
    t.name,
    t.status,
    sub.plan_id,
    (SELECT COUNT(*) FROM tenant_user tu WHERE tu.tenant_id = t.id AND tu.status = 'active'),
    t.created_at,
    t.suspended_at,
    t.suspend_reason
  FROM tenants t
  LEFT JOIN tenant_subscription sub ON sub.tenant_id = t.id
  ORDER BY t.created_at DESC;
$$;

-- 3. Detail view for one tenant — same shape as list plus member list.
CREATE OR REPLACE FUNCTION platform_tenant_summary(p_tenant_id text)
RETURNS TABLE (
  tenant_id     text,
  name          text,
  status        text,
  plan_id       text,
  created_at    timestamptz,
  suspended_at  timestamptz,
  suspended_by  text,
  suspend_reason text,
  member_count  bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    t.id, t.name, t.status, sub.plan_id, t.created_at,
    t.suspended_at, t.suspended_by, t.suspend_reason,
    (SELECT COUNT(*) FROM tenant_user tu WHERE tu.tenant_id = t.id AND tu.status = 'active')
  FROM tenants t
  LEFT JOIN tenant_subscription sub ON sub.tenant_id = t.id
  WHERE t.id = p_tenant_id;
$$;

-- 4. Tenant member list — used by the detail page so support can see who's
--    affected when they suspend.
CREATE OR REPLACE FUNCTION platform_tenant_members(p_tenant_id text)
RETURNS TABLE (
  user_id       text,
  external_id   text,
  email         text,
  display_name  text,
  status        text,
  roles         text[],
  last_login_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    tu.id,
    tu.external_id,
    COALESCE(tu.email, au.email),
    COALESCE(tu.display_name, au.display_name),
    tu.status,
    COALESCE(
      ARRAY(SELECT role FROM tenant_user_role WHERE tenant_user_id = tu.id ORDER BY role),
      ARRAY[]::text[]
    ),
    tu.last_login_at
  FROM tenant_user tu
  LEFT JOIN auth_user au ON au.id = tu.external_id
  WHERE tu.tenant_id = p_tenant_id
  ORDER BY tu.created_at;
$$;

-- 5. Tenant suspension — single-statement transition with audit trail.
--    Returns the new state so the caller can confirm + audit downstream.
CREATE OR REPLACE FUNCTION platform_set_tenant_status(
  p_tenant_id   text,
  p_new_status  text,
  p_actor_id    text,
  p_reason      text
)
RETURNS TABLE (tenant_id text, status text, suspended_at timestamptz, suspend_reason text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_new_status NOT IN ('active', 'suspended', 'archived') THEN
    RAISE EXCEPTION 'invalid status: %', p_new_status;
  END IF;

  RETURN QUERY
  UPDATE tenants t
  SET
    status         = p_new_status,
    suspended_at   = CASE WHEN p_new_status = 'active' THEN NULL ELSE COALESCE(t.suspended_at, now()) END,
    suspended_by   = CASE WHEN p_new_status = 'active' THEN NULL ELSE p_actor_id END,
    suspend_reason = CASE WHEN p_new_status = 'active' THEN NULL ELSE p_reason END
  WHERE t.id = p_tenant_id
  RETURNING t.id, t.status, t.suspended_at, t.suspend_reason;
END;
$$;

REVOKE ALL ON FUNCTION
  platform_roles_for_user(text),
  platform_list_tenants(),
  platform_tenant_summary(text),
  platform_tenant_members(text),
  platform_set_tenant_status(text, text, text, text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  platform_roles_for_user(text),
  platform_list_tenants(),
  platform_tenant_summary(text),
  platform_tenant_members(text),
  platform_set_tenant_status(text, text, text, text)
TO kasiros_app;
