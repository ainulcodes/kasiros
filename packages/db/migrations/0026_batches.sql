-- TECHNICAL_DESIGN §8.3 / §8.4 — Batch tracking + FEFO allocation.
--
-- Design: batches sit ALONGSIDE the existing materialized balance, not under
-- it. The balance stays authoritative for "how much do we have?" checks and
-- recipe-decrement quantities don't change. The batch layer adds:
--   1. Per-receipt traceability (which exact incoming lot is in this sale?)
--   2. Expiry tracking (which batches are near expiry?)
--   3. FEFO ordering at allocation time (oldest expiry consumed first).
--
-- Migration is back-compatible: existing GRNs / sales without batches keep
-- working. Batch creation happens only on the NEW GRN code path; FEFO
-- allocation activates only when batches exist for an ingredient.
--
-- Deferred (not bugs, scoping):
--   • Batch recall workflow (status='recalled' column exists; the GET endpoint
--     can filter, but no recall action endpoint yet).
--   • Batch disposal flow.
--   • Drill-down "which transactions consumed this batch?" UI (derivable
--     from stock_movement_batch_alloc).

CREATE TABLE IF NOT EXISTS batch (
  id                       text         PRIMARY KEY,
  tenant_id                text         NOT NULL,
  ingredient_id            text         NOT NULL REFERENCES ingredient(id),
  warehouse_id             text         NOT NULL REFERENCES warehouse(id),
  goods_receipt_line_id    text         REFERENCES goods_receipt_line(id),     -- null = manual stock-in
  batch_no                 text         NOT NULL,                              -- auto 'BT-YYYYMMDD-XXXXXX'
  supplier_lot_no          text,                                                -- supplier's own lot number
  manufacturing_date       date,
  expiry_date              date,
  received_at              timestamptz  NOT NULL DEFAULT now(),
  qty_received             numeric(18,4) NOT NULL,
  qty_remaining            numeric(18,4) NOT NULL,                              -- updated by allocs
  unit_cost                numeric(18,4) NOT NULL,
  status                   text         NOT NULL DEFAULT 'active',              -- 'active' | 'recalled' | 'disposed' | 'depleted'
  notes                    text,
  created_at               timestamptz  NOT NULL DEFAULT now(),
  updated_at               timestamptz  NOT NULL DEFAULT now()
);

-- FEFO lookup index: covers "active + non-expired batches with qty > 0 at this
-- (ingredient, warehouse), ordered by oldest expiry then receipt date".
CREATE INDEX IF NOT EXISTS batch_fefo
  ON batch (tenant_id, ingredient_id, warehouse_id, expiry_date NULLS LAST, received_at)
  WHERE status = 'active' AND qty_remaining > 0;

CREATE INDEX IF NOT EXISTS batch_expiring
  ON batch (tenant_id, expiry_date)
  WHERE expiry_date IS NOT NULL AND status = 'active' AND qty_remaining > 0;

-- m:1 alloc — each stock_movement_batch_alloc row says "this stock_movement
-- drew qty Q from batch B". Lets us reverse a void/refund to the exact
-- batches that were consumed.
CREATE TABLE IF NOT EXISTS stock_movement_batch_alloc (
  id                  text         PRIMARY KEY,
  tenant_id           text         NOT NULL,
  stock_movement_id   text         NOT NULL,                                    -- soft FK; stock_movement has no PK link table-side
  batch_id            text         NOT NULL REFERENCES batch(id),
  qty                 numeric(18,4) NOT NULL,                                   -- negative = consumed; positive = returned
  created_at          timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS smba_movement ON stock_movement_batch_alloc (stock_movement_id);
CREATE INDEX IF NOT EXISTS smba_batch    ON stock_movement_batch_alloc (batch_id);

-- ── Grants + RLS ─────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE ON batch TO kasiros_app;
REVOKE DELETE ON batch FROM kasiros_app;
GRANT SELECT, INSERT ON stock_movement_batch_alloc TO kasiros_app;
REVOKE UPDATE, DELETE ON stock_movement_batch_alloc FROM kasiros_app;          -- append-only alloc ledger
GRANT SELECT ON batch, stock_movement_batch_alloc TO kasiros_analytics;

ALTER TABLE batch ENABLE ROW LEVEL SECURITY; ALTER TABLE batch FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_movement_batch_alloc ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movement_batch_alloc FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON batch;
CREATE POLICY tenant_isolation ON batch
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON stock_movement_batch_alloc;
CREATE POLICY tenant_isolation ON stock_movement_batch_alloc
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
