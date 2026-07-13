-- TECHNICAL_DESIGN §10.2 / Phase 3 — Procurement engine.
--
-- Scope (financial-safety bar): supplier master + purchase order + 3-way
-- match (PO line ↔ GRN line ↔ received qty). Wraps the existing inventory
-- goods_receipt so receiving against a PO updates the PO line's received_qty
-- and the PO header's status.
--
-- Deferred (Phase 3 polish): supplier scoring/on-time rate, purchase
-- requisitions, multi-step approval workflow, supplier invoice as a separate
-- document (the GRN journal already books AP correctly).

CREATE TABLE IF NOT EXISTS supplier (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  code            text,
  name            text NOT NULL,
  npwp            text,                                          -- 15 or 16 digit
  is_pkp          boolean NOT NULL DEFAULT false,
  address         text,
  contact_name    text,
  phone           text,
  email           text,
  payment_terms_days integer NOT NULL DEFAULT 0,                 -- 0 = COD; 30 = NET-30
  default_currency text NOT NULL DEFAULT 'IDR',
  notes           text,
  status          text NOT NULL DEFAULT 'active',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS supplier_tenant   ON supplier (tenant_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS supplier_tenant_npwp ON supplier (tenant_id, npwp) WHERE npwp IS NOT NULL;

-- State machine: draft → submitted → approved → partially_received →
-- fully_received | cancelled. Once 'cancelled' or 'fully_received', a PO is
-- terminal (no more receipts).
CREATE TABLE IF NOT EXISTS purchase_order (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  supplier_id     text NOT NULL REFERENCES supplier(id),
  code            text NOT NULL,                                 -- 'PO-2026-0001'
  status          text NOT NULL DEFAULT 'draft',                 -- 'draft'|'submitted'|'approved'|'partially_received'|'fully_received'|'cancelled'
  ordered_at      timestamptz NOT NULL DEFAULT now(),
  expected_at     date,
  currency        text NOT NULL DEFAULT 'IDR',
  subtotal        numeric(18,4) NOT NULL DEFAULT 0,              -- snapshot on submit
  ppn_pct         numeric(5,2) NOT NULL DEFAULT 0,
  ppn_amount      numeric(18,4) NOT NULL DEFAULT 0,
  total           numeric(18,4) NOT NULL DEFAULT 0,
  notes           text,
  created_by      text NOT NULL,
  approved_by     text,
  approved_at     timestamptz,
  cancelled_by    text,
  cancelled_at    timestamptz,
  cancel_reason   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS purchase_order_supplier ON purchase_order (tenant_id, supplier_id, status);
CREATE INDEX IF NOT EXISTS purchase_order_status   ON purchase_order (tenant_id, status, ordered_at);

CREATE TABLE IF NOT EXISTS purchase_order_line (
  id                text PRIMARY KEY,
  purchase_order_id text NOT NULL REFERENCES purchase_order(id) ON DELETE CASCADE,
  tenant_id         text NOT NULL,
  ingredient_id     text NOT NULL REFERENCES ingredient(id),
  qty_ordered       numeric(18,4) NOT NULL,
  qty_received      numeric(18,4) NOT NULL DEFAULT 0,            -- updated by GRN; denormalized for fast 3-way checks
  unit_cost         numeric(18,4) NOT NULL,
  line_total        numeric(18,4) NOT NULL,
  notes             text
);

CREATE INDEX IF NOT EXISTS purchase_order_line_po ON purchase_order_line (purchase_order_id);

-- Link existing goods_receipt to a PO. Both columns nullable — a manual GRN
-- without a PO still works (back-compat with what's already shipped).
ALTER TABLE goods_receipt
  ADD COLUMN IF NOT EXISTS supplier_id        text REFERENCES supplier(id),
  ADD COLUMN IF NOT EXISTS purchase_order_id  text REFERENCES purchase_order(id);

ALTER TABLE goods_receipt_line
  ADD COLUMN IF NOT EXISTS purchase_order_line_id text REFERENCES purchase_order_line(id);

CREATE INDEX IF NOT EXISTS goods_receipt_po       ON goods_receipt (purchase_order_id) WHERE purchase_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS goods_receipt_supplier ON goods_receipt (supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS goods_receipt_line_po_line ON goods_receipt_line (purchase_order_line_id) WHERE purchase_order_line_id IS NOT NULL;

-- ── Grants ───────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE ON supplier              TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON purchase_order        TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON purchase_order_line   TO kasiros_app;
REVOKE DELETE ON supplier, purchase_order, purchase_order_line FROM kasiros_app;
GRANT SELECT ON supplier, purchase_order, purchase_order_line TO kasiros_analytics;

-- ── RLS ──────────────────────────────────────────────────────────────────
ALTER TABLE supplier            ENABLE ROW LEVEL SECURITY; ALTER TABLE supplier            FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_order      ENABLE ROW LEVEL SECURITY; ALTER TABLE purchase_order      FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_line ENABLE ROW LEVEL SECURITY; ALTER TABLE purchase_order_line FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON supplier;
CREATE POLICY tenant_isolation ON supplier
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON purchase_order;
CREATE POLICY tenant_isolation ON purchase_order
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON purchase_order_line;
CREATE POLICY tenant_isolation ON purchase_order_line
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
