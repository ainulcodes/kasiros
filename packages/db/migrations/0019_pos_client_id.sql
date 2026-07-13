-- Sync support (TECHNICAL_DESIGN §6.8). Offline POS devices generate the ULID
-- locally so that re-submitting a queued transaction after reconnect is a no-op
-- on the server. The server uses the client-supplied ULID directly as
-- `pos_transaction.id`, so duplicate replays are caught by the table's PK.
--
-- We keep a separate `client_id` column for clarity in logs/analytics — same
-- value as `id` for sync-originated rows, NULL for server-generated rows.

ALTER TABLE pos_transaction
  ADD COLUMN IF NOT EXISTS client_id text;

CREATE INDEX IF NOT EXISTS pos_tx_client_id ON pos_transaction (tenant_id, client_id) WHERE client_id IS NOT NULL;
