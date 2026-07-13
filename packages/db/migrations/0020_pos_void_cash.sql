-- TECHNICAL_DESIGN §6.3 (cash_drawer_movement) + §6.4.1 (void) financial-safety
-- closeout.
--
-- 1. cash_drawer_movement — paid-in / paid-out / drop legs against an open shift.
--    Append-only ledger: the Z-report sums these to reconcile the physical
--    drawer. Never UPDATE/DELETE (a correction is an opposing movement).
--
-- 2. Void itself needs no new table — it flips pos_transaction.status to
--    'voided', stamps voided_*, posts a reversing journal (journal already has
--    reversed_by_journal_id), reverses stock via opposing stock_movement rows,
--    and cancels kds_ticket rows. All columns already exist.

CREATE TABLE IF NOT EXISTS cash_drawer_movement (
  id            text         PRIMARY KEY,
  tenant_id     text         NOT NULL,
  shift_id      text         NOT NULL REFERENCES shift(id),
  outlet_id     text         NOT NULL,
  type          text         NOT NULL,                                  -- 'pay_in' | 'pay_out' | 'drop'
  amount        numeric(18,4) NOT NULL,                                  -- always positive; sign implied by type
  reason        text,
  performed_by  text         NOT NULL,
  created_at    timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cash_drawer_shift ON cash_drawer_movement (shift_id);

GRANT SELECT, INSERT ON cash_drawer_movement TO kasiros_app;
REVOKE UPDATE, DELETE ON cash_drawer_movement FROM kasiros_app;          -- append-only
GRANT SELECT ON cash_drawer_movement TO kasiros_analytics;

ALTER TABLE cash_drawer_movement ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_drawer_movement FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cash_drawer_movement;
CREATE POLICY tenant_isolation ON cash_drawer_movement
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
