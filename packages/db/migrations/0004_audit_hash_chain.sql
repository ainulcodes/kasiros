-- TECHNICAL_DESIGN §4.2 — immutable, hash-chained audit log.
--
--   prev_hash := hash of the latest existing row for this tenant (NULL for first)
--   hash      := SHA-256( prev_hash || canonical_serialization(NEW) )
--
-- The "canonical serialization" here is a delimited concatenation of all auditable
-- columns. Goal is deterministic tamper-evidence per tenant, not byte-for-byte
-- interop with any external JSON canonicalizer.
--
-- Concurrency: a per-tenant transaction-level advisory lock serializes inserts so
-- two parallel writers can't compute the same prev_hash.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION audit_log_chain() RETURNS trigger AS $$
DECLARE
  last_hash bytea;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id, 0));

  SELECT hash INTO last_hash
  FROM audit_log
  WHERE tenant_id = NEW.tenant_id
  ORDER BY occurred_at DESC, id DESC
  LIMIT 1;

  NEW.prev_hash := last_hash;
  NEW.hash := digest(
    COALESCE(last_hash, ''::bytea) ||
    convert_to(
      NEW.id              || '|' ||
      NEW.tenant_id       || '|' ||
      NEW.actor_id        || '|' ||
      NEW.actor_role      || '|' ||
      NEW.action          || '|' ||
      NEW.resource_type   || '|' ||
      NEW.resource_id     || '|' ||
      COALESCE(NEW.diff::text, '')         || '|' ||
      COALESCE(host(NEW.ip), '')           || '|' ||
      COALESCE(NEW.user_agent, '')         || '|' ||
      COALESCE(NEW.outlet_id, '')          || '|' ||
      NEW.occurred_at::text,
      'utf8'
    ),
    'sha256'
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_chain_trg ON audit_log;
CREATE TRIGGER audit_log_chain_trg
  BEFORE INSERT ON audit_log
  FOR EACH ROW
  EXECUTE FUNCTION audit_log_chain();
