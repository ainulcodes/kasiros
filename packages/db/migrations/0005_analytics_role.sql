-- TECHNICAL_DESIGN §2.2 — `kasiros_analytics` is the cross-tenant role used by
-- workers that legitimately need to read across tenants (event-outbox relay,
-- backups, AI training, platform monitoring). It has BYPASSRLS but every query
-- must filter on tenant_id explicitly, audited in PR review.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'kasiros_analytics') THEN
    CREATE ROLE kasiros_analytics LOGIN PASSWORD 'kasiros_analytics'
      NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO kasiros_analytics;
GRANT SELECT, UPDATE ON event_outbox TO kasiros_analytics;
GRANT SELECT ON tenants, product, audit_log, idempotency_records TO kasiros_analytics;
