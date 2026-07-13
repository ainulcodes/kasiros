-- TECHNICAL_DESIGN §9.10–§9.11 — HR + Payroll engine.
--
-- Scope (financial-safety bar):
--   * employee master with PTKP status + NIK + NPWP + basic_salary
--   * bpjs_rate table with effective dates (system defaults seeded)
--   * payroll_period (one row per (year, month))
--   * payroll_run header + per-employee detail
--   * payroll run posts a single balanced journal:
--       Dr Gaji & Tunjangan (6-1000) — total gross + employer BPJS
--           Cr Hutang PPh 21 (2-1200)        — PPh employee
--           Cr Hutang BPJS (2-1400)          — employer + employee BPJS
--           Cr Kas (1-1000)                  — net take-home + employer cash out
--
-- Deferred:
--   * Allowance / THR / bonus components (only basic_salary + JHT employee
--     deduction enter the calculation today).
--   * Termination workflows / final settlement / PPh 21 December correction.
--   * Bank payroll integration / payment file exports.
--   * Salary slip PDF.

CREATE TABLE IF NOT EXISTS employee (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  code            text,
  name            text NOT NULL,
  nik             text,                                              -- 16-digit national ID
  npwp            text,                                              -- 15 or 16 digit
  ptkp_status     text NOT NULL DEFAULT 'TK/0',                      -- 'TK/0'..'TK/3', 'K/0'..'K/3', 'K/I/0'..'K/I/3'
  basic_salary    numeric(18,2) NOT NULL DEFAULT 0,
  bank_name       text,
  bank_account_no text,
  email           text,
  phone           text,
  joined_at       date,
  terminated_at   date,
  status          text NOT NULL DEFAULT 'active',                    -- 'active'|'inactive'
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS employee_tenant ON employee (tenant_id) WHERE deleted_at IS NULL;

-- BPJS rates table (§9.11). System defaults live with tenant_id=NULL; tenants
-- may override per-tenant by inserting their own row. When rates change in
-- law, the seed inserts a NEW row with the new effective_from — past payroll
-- runs are immutable so old rates stay applicable.
CREATE TABLE IF NOT EXISTS bpjs_rate (
  id              text PRIMARY KEY,
  tenant_id       text,                                              -- NULL = system default
  program         text NOT NULL,                                     -- 'jkk'|'jkm'|'jht'|'jp'|'kesehatan'
  effective_from  date NOT NULL,
  effective_to    date,                                              -- null = currently in effect
  employer_pct    numeric(6,4) NOT NULL,
  employee_pct    numeric(6,4) NOT NULL,
  wage_cap        numeric(18,2),
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bpjs_rate_lookup
  ON bpjs_rate (tenant_id, program, effective_from);

CREATE TABLE IF NOT EXISTS payroll_period (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  year            int  NOT NULL,
  month           int  NOT NULL,
  status          text NOT NULL DEFAULT 'open',                      -- 'open'|'run'|'closed'
  opened_at       timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, year, month)
);

CREATE TABLE IF NOT EXISTS payroll_run (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  payroll_period_id text NOT NULL REFERENCES payroll_period(id),
  journal_id      text,
  run_at          timestamptz NOT NULL DEFAULT now(),
  run_by          text NOT NULL,
  total_gross     numeric(18,2) NOT NULL DEFAULT 0,
  total_pph21     numeric(18,2) NOT NULL DEFAULT 0,
  total_bpjs_employee numeric(18,2) NOT NULL DEFAULT 0,
  total_bpjs_employer numeric(18,2) NOT NULL DEFAULT 0,
  total_net       numeric(18,2) NOT NULL DEFAULT 0,
  notes           text
);

CREATE TABLE IF NOT EXISTS payroll_run_line (
  id              text PRIMARY KEY,
  payroll_run_id  text NOT NULL REFERENCES payroll_run(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  employee_id     text NOT NULL REFERENCES employee(id),
  gross           numeric(18,2) NOT NULL,
  biaya_jabatan   numeric(18,2) NOT NULL,
  jht_employee    numeric(18,2) NOT NULL,
  kesehatan_employee numeric(18,2) NOT NULL,
  ptkp            numeric(18,2) NOT NULL,
  pkp             numeric(18,2) NOT NULL,
  pph21_annual    numeric(18,2) NOT NULL,
  pph21_monthly   numeric(18,2) NOT NULL,
  jkk_employer    numeric(18,2) NOT NULL,
  jkm_employer    numeric(18,2) NOT NULL,
  jht_employer    numeric(18,2) NOT NULL,
  jp_employer     numeric(18,2) NOT NULL,
  jp_employee     numeric(18,2) NOT NULL,
  kesehatan_employer numeric(18,2) NOT NULL,
  net_take_home   numeric(18,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS payroll_run_line_run ON payroll_run_line (payroll_run_id);

GRANT SELECT, INSERT, UPDATE ON employee, bpjs_rate, payroll_period TO kasiros_app;
GRANT SELECT, INSERT ON payroll_run, payroll_run_line TO kasiros_app;
REVOKE DELETE ON employee, bpjs_rate, payroll_period, payroll_run, payroll_run_line FROM kasiros_app;
REVOKE UPDATE ON payroll_run, payroll_run_line FROM kasiros_app;     -- payroll runs are append-only
GRANT SELECT ON employee, bpjs_rate, payroll_period, payroll_run, payroll_run_line TO kasiros_analytics;

-- RLS — bpjs_rate's system defaults (tenant_id IS NULL) are visible to everyone.
ALTER TABLE employee         ENABLE ROW LEVEL SECURITY; ALTER TABLE employee         FORCE ROW LEVEL SECURITY;
ALTER TABLE payroll_period   ENABLE ROW LEVEL SECURITY; ALTER TABLE payroll_period   FORCE ROW LEVEL SECURITY;
ALTER TABLE payroll_run      ENABLE ROW LEVEL SECURITY; ALTER TABLE payroll_run      FORCE ROW LEVEL SECURITY;
ALTER TABLE payroll_run_line ENABLE ROW LEVEL SECURITY; ALTER TABLE payroll_run_line FORCE ROW LEVEL SECURITY;
ALTER TABLE bpjs_rate        ENABLE ROW LEVEL SECURITY; ALTER TABLE bpjs_rate        FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON employee;
CREATE POLICY tenant_isolation ON employee
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON payroll_period;
CREATE POLICY tenant_isolation ON payroll_period
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON payroll_run;
CREATE POLICY tenant_isolation ON payroll_run
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON payroll_run_line;
CREATE POLICY tenant_isolation ON payroll_run_line
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON bpjs_rate;
CREATE POLICY tenant_isolation ON bpjs_rate
  USING (tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true));

-- Seed Indonesian 2024 system defaults (§9.11 table). Tenants can override
-- per-tenant later by inserting their own rows with effective_from.
INSERT INTO bpjs_rate (id, tenant_id, program, effective_from, employer_pct, employee_pct, wage_cap, notes) VALUES
  ('BPJSDEF_JKK_DEFAULT',  NULL, 'jkk',       '2024-01-01', 0.0024, 0,      NULL,         'Default low risk class (0.24%)'),
  ('BPJSDEF_JKM_DEFAULT',  NULL, 'jkm',       '2024-01-01', 0.0030, 0,      NULL,         'JKM employer 0.30%'),
  ('BPJSDEF_JHT_DEFAULT',  NULL, 'jht',       '2024-01-01', 0.0370, 0.0200, NULL,         'JHT employer 3.70%, employee 2.00%'),
  ('BPJSDEF_JP_DEFAULT',   NULL, 'jp',        '2024-01-01', 0.0200, 0.0100, 9559600,      'JP employer 2.00%, employee 1.00%, cap Rp9,559,600'),
  ('BPJSDEF_KES_DEFAULT',  NULL, 'kesehatan', '2024-01-01', 0.0400, 0.0100, 12000000,     'Health employer 4.00%, employee 1.00%, cap Rp12,000,000')
ON CONFLICT (id) DO NOTHING;
