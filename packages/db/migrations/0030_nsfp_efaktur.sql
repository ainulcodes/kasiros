-- TECHNICAL_DESIGN §9.9.1 — NSFP (Nomor Seri Faktur Pajak) production gap.
--
-- Production e-Faktur submission requires every output PPN invoice to carry
-- an NSFP number issued by DJP. The operator requests a range
-- (e.g. 000.000-25.00000001 to 000.000-25.00000100) from the DJP portal;
-- our job is to track the range and assign the next available number to each
-- output PPN transaction that has a customer with NPWP.

CREATE TABLE IF NOT EXISTS nsfp_allocation (
  id                text PRIMARY KEY,
  tenant_id         text NOT NULL,
  -- DJP NSFP numbers are 13 digits: KKK.SBB-YY.NNNNNNNN where
  --   KKK    = transaction code (we use '010' = standard sale by default)
  --   SBB    = branch code (operator's NPWP branch, usually '000')
  --   YY     = 2-digit year of allocation
  --   NNNNNN = 8-digit sequence within the range (DJP-allocated)
  -- We store the prefix as one normalized 3-char branch field for readability;
  -- the formatter reassembles the full 16-char display form on output.
  branch_code       text NOT NULL,                                -- 3 digits, e.g. '000'
  year              int  NOT NULL,                                -- 2-digit year as 4-digit (e.g. 2026)
  start_no          bigint NOT NULL,                              -- inclusive lower bound
  end_no            bigint NOT NULL,                              -- inclusive upper bound
  next_no           bigint NOT NULL,                              -- next sequence to assign (start_no..end_no+1)
  status            text NOT NULL DEFAULT 'active'                -- 'active' | 'exhausted' | 'revoked'
                    CHECK (status IN ('active', 'exhausted', 'revoked')),
  notes             text,
  allocated_at      timestamptz NOT NULL DEFAULT now(),
  exhausted_at      timestamptz,
  revoked_at        timestamptz,
  created_by        text,
  CONSTRAINT nsfp_alloc_range_ok CHECK (start_no <= end_no AND next_no >= start_no AND next_no <= end_no + 1)
);

CREATE INDEX IF NOT EXISTS nsfp_alloc_tenant ON nsfp_allocation (tenant_id, status, year);

ALTER TABLE nsfp_allocation ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nsfp_allocation;
CREATE POLICY tenant_isolation ON nsfp_allocation
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON nsfp_allocation TO kasiros_app;
-- Allocations are an audit trail. Don't allow rows to be deleted.
REVOKE DELETE ON nsfp_allocation FROM kasiros_app;

-- ── pos_transaction: faktur_pajak_no ────────────────────────────────────
-- The 16-char formatted faktur number assigned at POS commit when the
-- transaction has a customer with an NPWP. NULL = walk-in or non-PKP customer.
ALTER TABLE pos_transaction
  ADD COLUMN IF NOT EXISTS faktur_pajak_no text;

-- Unique per tenant when set (a number must only ever appear on one transaction).
CREATE UNIQUE INDEX IF NOT EXISTS pos_transaction_faktur_uniq
  ON pos_transaction (tenant_id, faktur_pajak_no)
  WHERE faktur_pajak_no IS NOT NULL;

-- ── Tax calendar deadlines ──────────────────────────────────────────────
-- Per-period derived deadlines so the operator sees what's coming up.
-- We keep this as a generated view + a small overrides table for one-off
-- deadlines (e.g. SPT Tahunan, BPJS payment due).
CREATE TABLE IF NOT EXISTS tax_calendar_override (
  id                text PRIMARY KEY,
  tenant_id         text NOT NULL,
  due_date          date NOT NULL,
  category          text NOT NULL,                                -- 'ppn' | 'pph21' | 'pph25' | 'spt' | 'bpjs' | 'other'
  title             text NOT NULL,
  notes             text,
  status            text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'done', 'skipped')),
  done_at           timestamptz,
  done_by           text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_cal_tenant_due ON tax_calendar_override (tenant_id, due_date);

ALTER TABLE tax_calendar_override ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tax_calendar_override;
CREATE POLICY tenant_isolation ON tax_calendar_override
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON tax_calendar_override TO kasiros_app;
