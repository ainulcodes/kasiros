-- /v1/auth/login and /v1/auth/switch-tenant need to enumerate ALL tenants a
-- user belongs to BEFORE any tenant scope is established. That cross-tenant
-- read must bypass RLS, but kasiros_app is NOBYPASSRLS by design.
--
-- This SECURITY DEFINER helper is the narrow privileged surface: it returns
-- only (tenant_id, tenant_name, role) rows joined from tenant_user /
-- tenant_user_role / tenants for a single external_id. No bulk listing, no
-- writes, no other tables.

CREATE OR REPLACE FUNCTION auth_tenants_for_user(p_external_id text)
RETURNS TABLE (
  tenant_id text,
  tenant_name text,
  role text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT tu.tenant_id, t.name AS tenant_name, tur.role
  FROM tenant_user tu
  JOIN tenants t ON t.id = tu.tenant_id
  LEFT JOIN tenant_user_role tur
    ON tur.tenant_user_id = tu.id
  WHERE tu.external_id = p_external_id
    AND tu.status = 'active';
$$;

REVOKE ALL ON FUNCTION auth_tenants_for_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_tenants_for_user(text) TO kasiros_app;
