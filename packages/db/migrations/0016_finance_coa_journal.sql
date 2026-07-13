-- TECHNICAL_DESIGN §9.3, §9.4 — Finance scaffold: CoA + fiscal_period + journal + journal_line.
-- Append-only journal: REVOKE DELETE; UPDATE limited to status flips at app layer.

CREATE TABLE IF NOT EXISTS chart_of_account (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  code            text NOT NULL,
  name            text NOT NULL,
  type            text NOT NULL,                                       -- asset | liability | equity | revenue | expense | contra_asset | contra_revenue
  normal_balance  text NOT NULL,                                       -- 'debit' | 'credit'
  parent_id       text REFERENCES chart_of_account(id),
  is_postable     boolean NOT NULL DEFAULT true,
  is_system       boolean NOT NULL DEFAULT false,
  cash_flow_class text,
  outlet_scope    text DEFAULT 'global',
  outlet_id       text,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS coa_tenant_code ON chart_of_account (tenant_id, code, COALESCE(outlet_id, ''));

CREATE TABLE IF NOT EXISTS fiscal_period (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  year        int NOT NULL,
  month       int NOT NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'open',                            -- open | closing | closed
  closed_at   timestamptz,
  closed_by   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_period_tenant_yr_month
  ON fiscal_period (tenant_id, year, month);

CREATE TABLE IF NOT EXISTS journal (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  period_id       text NOT NULL REFERENCES fiscal_period(id),
  outlet_id       text,
  journal_type    text NOT NULL,                                       -- sale | purchase | payment | receipt | payroll | adjustment | opening | closing | reversing
  source_type     text,                                                -- transaction | goods_receipt | expense | payroll | opname | manual
  source_id       text,
  reference_no    text NOT NULL,
  date            date NOT NULL,
  description     text,
  total_debit     numeric(18,4) NOT NULL,
  total_credit    numeric(18,4) NOT NULL,
  status          text NOT NULL DEFAULT 'posted',                      -- draft | posted | reversed
  posted_at       timestamptz,
  posted_by       text,
  reversed_by_journal_id text REFERENCES journal(id),
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (total_debit = total_credit)
);
CREATE INDEX IF NOT EXISTS journal_period ON journal (tenant_id, period_id, status);
CREATE INDEX IF NOT EXISTS journal_source ON journal (source_type, source_id);
CREATE INDEX IF NOT EXISTS journal_date ON journal (tenant_id, date);

CREATE TABLE IF NOT EXISTS journal_line (
  id              text PRIMARY KEY,
  journal_id      text NOT NULL REFERENCES journal(id) ON DELETE RESTRICT,
  tenant_id       text NOT NULL,
  account_id      text NOT NULL REFERENCES chart_of_account(id),
  outlet_id       text,
  debit           numeric(18,4) NOT NULL DEFAULT 0,
  credit          numeric(18,4) NOT NULL DEFAULT 0,
  description     text,
  customer_id     text,
  product_id      text,
  ingredient_id   text,
  cost_center     text,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX IF NOT EXISTS jl_journal ON journal_line (journal_id);
CREATE INDEX IF NOT EXISTS jl_account ON journal_line (account_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON chart_of_account TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON fiscal_period TO kasiros_app;
GRANT SELECT, INSERT, UPDATE ON journal TO kasiros_app;
GRANT SELECT, INSERT ON journal_line TO kasiros_app;
REVOKE DELETE ON journal, journal_line FROM kasiros_app;

GRANT SELECT ON chart_of_account, fiscal_period, journal, journal_line TO kasiros_analytics;

DO $$
DECLARE t text;
BEGIN
  FOR t IN VALUES ('chart_of_account'), ('fiscal_period'), ('journal'), ('journal_line')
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
