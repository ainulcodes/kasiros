-- TECHNICAL_DESIGN §10.3 — refund of a sale.
--
-- Sprint 6 MVP: refund header + per-item rows. No separate refund payment record
-- (we just write a reversing journal); full refund-payment leg lands when
-- multi-payment splits arrive in Sprint 9.

CREATE TABLE IF NOT EXISTS refund (
  id                   text PRIMARY KEY,
  tenant_id            text NOT NULL,
  transaction_id       text NOT NULL REFERENCES pos_transaction(id),
  outlet_id            text NOT NULL,
  total_amount         numeric(18,4) NOT NULL,
  reason               text,
  performed_by         text NOT NULL,
  approved_by          text,
  return_to_stock      boolean NOT NULL DEFAULT false,
  refunded_payment_id  text REFERENCES payment(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS refund_tx ON refund (transaction_id);

CREATE TABLE IF NOT EXISTS refund_item (
  id                   text PRIMARY KEY,
  refund_id            text NOT NULL REFERENCES refund(id) ON DELETE CASCADE,
  tenant_id            text NOT NULL,
  transaction_item_id  text NOT NULL REFERENCES pos_transaction_item(id),
  qty                  numeric(12,4) NOT NULL,
  amount               numeric(18,4) NOT NULL,
  return_to_stock      boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS refund_item_refund ON refund_item (refund_id);

GRANT SELECT, INSERT ON refund, refund_item TO kasiros_app;
REVOKE UPDATE, DELETE ON refund, refund_item FROM kasiros_app;
GRANT SELECT ON refund, refund_item TO kasiros_analytics;

ALTER TABLE refund      ENABLE ROW LEVEL SECURITY; ALTER TABLE refund      FORCE ROW LEVEL SECURITY;
ALTER TABLE refund_item ENABLE ROW LEVEL SECURITY; ALTER TABLE refund_item FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON refund;
CREATE POLICY tenant_isolation ON refund
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON refund_item;
CREATE POLICY tenant_isolation ON refund_item
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
