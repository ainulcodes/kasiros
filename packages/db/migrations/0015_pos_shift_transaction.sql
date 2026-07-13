-- TECHNICAL_DESIGN §6.3 — Shift, transaction, transaction_item, payment.
-- Sprint 5 MVP: single payment per transaction, no order_session/table layout/KDS.
-- Sprint 6 (offline-first) adds those + receipt-number block reservation.

CREATE TABLE IF NOT EXISTS shift (
  id              text         PRIMARY KEY,
  tenant_id       text         NOT NULL,
  outlet_id       text         NOT NULL REFERENCES outlet(id),
  user_id         text         NOT NULL,
  status          text         NOT NULL DEFAULT 'open',
  opened_at       timestamptz  NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  opening_float   numeric(18,4) NOT NULL DEFAULT 0,
  cash_counted    numeric(18,4),
  cash_expected   numeric(18,4),
  variance        numeric(18,4),
  variance_reason text,
  closed_report   jsonb
);
-- Only one open shift per (outlet, user) — enforced at app layer; partial unique
-- index would require more complex SQL with status filter.
CREATE INDEX IF NOT EXISTS shift_open_per_user ON shift (tenant_id, outlet_id, user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS shift_outlet_opened ON shift (tenant_id, outlet_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS pos_transaction (
  id                  text         PRIMARY KEY,
  tenant_id           text         NOT NULL,
  outlet_id           text         NOT NULL REFERENCES outlet(id),
  shift_id            text         NOT NULL REFERENCES shift(id),
  customer_id         text,
  receipt_number      text         NOT NULL,
  status              text         NOT NULL DEFAULT 'open',
  order_type          text         NOT NULL DEFAULT 'dine_in',
  pax                 int          NOT NULL DEFAULT 1,
  subtotal            numeric(18,4) NOT NULL DEFAULT 0,
  discount_total      numeric(18,4) NOT NULL DEFAULT 0,
  service_charge      numeric(18,4) NOT NULL DEFAULT 0,
  tax_total           numeric(18,4) NOT NULL DEFAULT 0,
  rounding            numeric(18,4) NOT NULL DEFAULT 0,
  gratuity            numeric(18,4) NOT NULL DEFAULT 0,
  grand_total         numeric(18,4) NOT NULL DEFAULT 0,
  paid_total          numeric(18,4) NOT NULL DEFAULT 0,
  change_due          numeric(18,4) NOT NULL DEFAULT 0,
  currency            text         NOT NULL DEFAULT 'IDR',
  notes               text,
  opened_at           timestamptz  NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  closed_at           timestamptz,
  voided_at           timestamptz,
  voided_by           text,
  void_reason         text,
  device_id           text,
  source              text         NOT NULL DEFAULT 'pos',
  created_at          timestamptz  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pos_tx_receipt
  ON pos_transaction (tenant_id, outlet_id, receipt_number);
CREATE INDEX IF NOT EXISTS pos_tx_outlet_paid_at
  ON pos_transaction (tenant_id, outlet_id, paid_at DESC) WHERE status IN ('paid', 'closed', 'partial_refunded');
CREATE INDEX IF NOT EXISTS pos_tx_shift ON pos_transaction (shift_id);

CREATE TABLE IF NOT EXISTS pos_transaction_item (
  id              text          PRIMARY KEY,
  transaction_id  text          NOT NULL REFERENCES pos_transaction(id) ON DELETE RESTRICT,
  tenant_id       text          NOT NULL,
  product_id      text          NOT NULL,
  variant_id      text,
  sku             text          NOT NULL,
  name            text          NOT NULL,
  qty             numeric(12,4) NOT NULL,
  unit            text          NOT NULL DEFAULT 'pcs',
  unit_price      numeric(18,4) NOT NULL,
  line_subtotal   numeric(18,4) NOT NULL,
  line_discount   numeric(18,4) NOT NULL DEFAULT 0,
  tax_rate        numeric(5,2)  NOT NULL DEFAULT 0,
  tax_inclusive   boolean       NOT NULL DEFAULT true,
  tax_amount      numeric(18,4) NOT NULL DEFAULT 0,
  line_total      numeric(18,4) NOT NULL,
  hpp_unit        numeric(18,4),
  notes           text,
  status          text          NOT NULL DEFAULT 'active',
  sort_order      int           NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pos_tx_item_tx ON pos_transaction_item (transaction_id);

CREATE TABLE IF NOT EXISTS payment (
  id                  text          PRIMARY KEY,
  transaction_id      text          NOT NULL REFERENCES pos_transaction(id),
  tenant_id           text          NOT NULL,
  method              text          NOT NULL,
  provider            text,
  amount              numeric(18,4) NOT NULL,
  currency            text          NOT NULL DEFAULT 'IDR',
  fx_rate             numeric(18,8) NOT NULL DEFAULT 1,
  amount_idr          numeric(18,4) NOT NULL,
  reference           text,
  status              text          NOT NULL DEFAULT 'settled',
  settled_at          timestamptz,
  failed_at           timestamptz,
  failure_reason      text,
  raw_response        jsonb,
  created_at          timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_tx ON payment (transaction_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON shift TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON pos_transaction TO kasiros_app;       -- voids = update; full delete blocked
GRANT SELECT, INSERT, UPDATE ON pos_transaction_item TO kasiros_app;  -- voids = update
GRANT SELECT, INSERT, UPDATE ON payment TO kasiros_app;
REVOKE DELETE ON pos_transaction, pos_transaction_item, payment FROM kasiros_app;

GRANT SELECT ON shift, pos_transaction, pos_transaction_item, payment TO kasiros_analytics;

DO $$
DECLARE t text;
BEGIN
  FOR t IN VALUES ('shift'), ('pos_transaction'), ('pos_transaction_item'), ('payment')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE  ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      t
    );
  END LOOP;
END $$;
