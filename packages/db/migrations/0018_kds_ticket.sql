-- TECHNICAL_DESIGN §6.9 — KDS tickets (in-DB queue for Sprint 6; WebSocket layered
-- on top of this in the same sprint via a separate channel — for now, polling).
--
-- A ticket is a unit of kitchen work — typically one-per-tx-item, but a station
-- can show multiple tickets aggregated by transaction.

CREATE TABLE IF NOT EXISTS kds_ticket (
  id                   text         PRIMARY KEY,
  tenant_id            text         NOT NULL,
  outlet_id            text         NOT NULL,
  transaction_id       text         NOT NULL REFERENCES pos_transaction(id),
  transaction_item_id  text         NOT NULL REFERENCES pos_transaction_item(id),
  station_id           text,
  product_name         text         NOT NULL,                              -- snapshot
  qty                  numeric(12,4) NOT NULL,
  notes                text,
  status               text         NOT NULL DEFAULT 'fired',              -- 'fired' | 'in_progress' | 'ready' | 'served' | 'cancelled'
  fired_at             timestamptz  NOT NULL DEFAULT now(),
  in_progress_at       timestamptz,
  ready_at             timestamptz,
  served_at            timestamptz,
  cancelled_at         timestamptz,
  prepared_by          text,
  sequence_number      int,                                                 -- per-outlet ascending; for FIFO display order
  created_at           timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kds_pending
  ON kds_ticket (tenant_id, outlet_id, station_id, fired_at)
  WHERE status IN ('fired', 'in_progress');

CREATE INDEX IF NOT EXISTS kds_tx ON kds_ticket (transaction_id);

GRANT SELECT, INSERT, UPDATE ON kds_ticket TO kasiros_app;
REVOKE DELETE ON kds_ticket FROM kasiros_app;                             -- cancellation is a status flip, not a delete
GRANT SELECT ON kds_ticket TO kasiros_analytics;

ALTER TABLE kds_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE kds_ticket FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON kds_ticket;
CREATE POLICY tenant_isolation ON kds_ticket
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
