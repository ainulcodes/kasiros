-- TECHNICAL_DESIGN §8.6 / §10.2 (Goods Receipt) + §10.4 (Stock Opname).
--
-- Financial-safety bar — same scoping philosophy as POS:
--   * Goods receipt WITHOUT Procurement Engine 4: no PO, no 3-way matching,
--     no batch/FEFO (Sprint 8). A GRN here = receive stock at a unit cost,
--     move the materialized balance, recompute weighted-average cost, and
--     post the purchase journal. That is the part that must be correct.
--   * Stock opname: open snapshot → counts → commit posts the variance as
--     adj_plus / adj_minus movements + a Selisih Persediaan journal.
--
-- goods_receipt(_line): append-only ledger documents (never UPDATE/DELETE).
-- opname_session/_line: mutable until committed (status + counts change), so
-- UPDATE is granted; DELETE is not (a session is cancelled, not deleted).

CREATE TABLE IF NOT EXISTS goods_receipt (
  id            text         PRIMARY KEY,
  tenant_id     text         NOT NULL,
  reference_no  text,
  supplier_name text,
  terms         text         NOT NULL DEFAULT 'cod',                 -- 'cod' | 'net'
  subtotal      numeric(18,4) NOT NULL,
  ppn_amount    numeric(18,4) NOT NULL DEFAULT 0,
  total         numeric(18,4) NOT NULL,
  journal_id    text,
  notes         text,
  received_by   text         NOT NULL,
  received_at   timestamptz  NOT NULL DEFAULT now(),
  created_at    timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS goods_receipt_tenant ON goods_receipt (tenant_id, received_at);

CREATE TABLE IF NOT EXISTS goods_receipt_line (
  id                text         PRIMARY KEY,
  goods_receipt_id  text         NOT NULL REFERENCES goods_receipt(id) ON DELETE CASCADE,
  tenant_id         text         NOT NULL,
  ingredient_id     text         NOT NULL REFERENCES ingredient(id),
  warehouse_id      text         NOT NULL REFERENCES warehouse(id),
  qty               numeric(18,4) NOT NULL,
  unit_cost         numeric(18,4) NOT NULL,
  line_total        numeric(18,4) NOT NULL,
  movement_id       text
);

CREATE INDEX IF NOT EXISTS goods_receipt_line_grn ON goods_receipt_line (goods_receipt_id);

CREATE TABLE IF NOT EXISTS opname_session (
  id                   text         PRIMARY KEY,
  tenant_id            text         NOT NULL,
  warehouse_id         text         NOT NULL REFERENCES warehouse(id),
  status               text         NOT NULL DEFAULT 'open',          -- 'open'|'counting'|'committed'|'cancelled'
  variance_value       numeric(18,4) NOT NULL DEFAULT 0,
  journal_id           text,
  notes                text,
  opened_by            text         NOT NULL,
  opened_at            timestamptz  NOT NULL DEFAULT now(),
  committed_by         text,
  committed_at         timestamptz,
  created_at           timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS opname_session_tenant ON opname_session (tenant_id, status);

CREATE TABLE IF NOT EXISTS opname_line (
  id            text         PRIMARY KEY,
  session_id    text         NOT NULL REFERENCES opname_session(id) ON DELETE CASCADE,
  tenant_id     text         NOT NULL,
  ingredient_id text         NOT NULL REFERENCES ingredient(id),
  qty_system    numeric(18,4) NOT NULL,                               -- snapshot at open
  qty_counted   numeric(18,4),                                        -- null until counted
  variance      numeric(18,4),                                        -- counted - system
  unit_cost     numeric(18,4) NOT NULL DEFAULT 0,                     -- WAC snapshot for valuation
  movement_id   text
);

CREATE INDEX IF NOT EXISTS opname_line_session ON opname_line (session_id);

GRANT SELECT, INSERT ON goods_receipt, goods_receipt_line TO kasiros_app;
REVOKE UPDATE, DELETE ON goods_receipt, goods_receipt_line FROM kasiros_app;
GRANT SELECT, INSERT, UPDATE ON opname_session, opname_line TO kasiros_app;
REVOKE DELETE ON opname_session, opname_line FROM kasiros_app;
GRANT SELECT ON goods_receipt, goods_receipt_line, opname_session, opname_line
  TO kasiros_analytics;

ALTER TABLE goods_receipt       ENABLE ROW LEVEL SECURITY; ALTER TABLE goods_receipt       FORCE ROW LEVEL SECURITY;
ALTER TABLE goods_receipt_line  ENABLE ROW LEVEL SECURITY; ALTER TABLE goods_receipt_line  FORCE ROW LEVEL SECURITY;
ALTER TABLE opname_session      ENABLE ROW LEVEL SECURITY; ALTER TABLE opname_session      FORCE ROW LEVEL SECURITY;
ALTER TABLE opname_line         ENABLE ROW LEVEL SECURITY; ALTER TABLE opname_line         FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON goods_receipt;
CREATE POLICY tenant_isolation ON goods_receipt
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON goods_receipt_line;
CREATE POLICY tenant_isolation ON goods_receipt_line
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON opname_session;
CREATE POLICY tenant_isolation ON opname_session
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON opname_line;
CREATE POLICY tenant_isolation ON opname_line
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
