-- TECHNICAL_DESIGN §6.8.4 — Offline-first sync.
--
-- Idempotency log for client-generated ops. `transaction.create` is already
-- handled by pos_transaction.client_id; this table covers EVERYTHING ELSE
-- (void, refund, shift.open/close, cash_drawer.movement) so a replayed batch
-- returns the cached response per op instead of re-applying side effects.
--
-- Cached response is the FULL per-op result envelope so the client gets the
-- exact same status/server_state/conflict on replay.
--
-- 24h TTL is policy (§6.8.3 "delete after 24h retention"); we don't enforce
-- it in this migration — a background cleanup job lands later.

CREATE TABLE IF NOT EXISTS sync_op_log (
  tenant_id      text NOT NULL,
  client_op_id   text NOT NULL,
  op_type        text NOT NULL,
  response_json  jsonb NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, client_op_id)
);

CREATE INDEX IF NOT EXISTS sync_op_log_recent
  ON sync_op_log (tenant_id, processed_at DESC);

GRANT SELECT, INSERT ON sync_op_log TO kasiros_app;
REVOKE UPDATE, DELETE ON sync_op_log FROM kasiros_app;                -- append-only ledger

ALTER TABLE sync_op_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_op_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON sync_op_log;
CREATE POLICY tenant_isolation ON sync_op_log
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
