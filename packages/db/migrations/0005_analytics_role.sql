-- TECHNICAL_DESIGN §2.2 — `kasiros_analytics` is the cross-tenant role used by
-- workers that legitimately need to read across tenants (event-outbox relay,
-- backups, AI training, platform monitoring). It has BYPASSRLS but every query
-- must filter on tenant_id explicitly, audited in PR review.
--
-- Managed-Postgres compatibility: some providers (e.g. Neon free tier) reject
-- BYPASSRLS at CREATE ROLE time because it requires superuser. We fall back
-- to creating the role WITHOUT BYPASSRLS in that case. Consequence for those
-- deploys: background workers that read cross-tenant (relay, backups) must be
-- disabled or run via a different mechanism. For a self-hosted Postgres (dev,
-- Oracle Cloud, RDS, etc.) the first branch succeeds and everything works.

-- Try with BYPASSRLS (superuser-only). Falls back to no-BYPASSRLS on managed
-- Postgres like Neon free tier — cross-tenant workers must then be disabled
-- (RELAY_DISABLED=true). Password strong enough for managed control-plane
-- policies; local dev docker-compose + .env must use the same value.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'kasiros_analytics') THEN
    BEGIN
      CREATE ROLE kasiros_analytics LOGIN PASSWORD 'KasirosAnalytics_Dev_2024!Managed'
        NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'kasiros_analytics: BYPASSRLS not permitted, creating without it';
      CREATE ROLE kasiros_analytics LOGIN PASSWORD 'KasirosAnalytics_Dev_2024!Managed'
        NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO kasiros_analytics;
GRANT SELECT, UPDATE ON event_outbox TO kasiros_analytics;
GRANT SELECT ON tenants, product, audit_log, idempotency_records TO kasiros_analytics;
