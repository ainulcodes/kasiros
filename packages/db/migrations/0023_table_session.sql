-- TECHNICAL_DESIGN §6.3, §6.4.2, §6.4.4 — dine-in tables + order session.
--
-- Scope (financial-safety bar):
--   * restaurant_table — physical table with state machine
--   * order_session    — one dining session at one table (one-to-many txns)
--   * pos_transaction.session_id — soft FK link (nullable, so kiosk model
--     keeps working when no session is attached)
--
-- Deferred (PRD §3.2 sub-features that would compound the scope):
--   * table_layout (visual floor plan map)
--   * reserve / cancel-reserve (#10)
--   * move session between tables (#11)
--   * merge sessions (#12)
--   * split-bill within a session (#13)
--
-- State machine — table_status:
--   available → seated → occupied → released → dirty → cleaned → available
--   available → blocked  (admin)
--   available → reserved → seated → occupied  (deferred; column exists)
--
-- State machine — order_session.status:
--   open → closed   (all transactions paid/voided)
--   open → voided   (session abandoned)

CREATE TABLE IF NOT EXISTS restaurant_table (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL,
  outlet_id           text NOT NULL,
  code                text NOT NULL,
  label               text,
  capacity            int NOT NULL DEFAULT 2,
  status              text NOT NULL DEFAULT 'available',           -- 'available'|'occupied'|'reserved'|'dirty'|'blocked'
  current_session_id  text,                                         -- soft FK; resolved at app layer (cyclic with order_session)
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  UNIQUE (tenant_id, outlet_id, code)
);

CREATE INDEX IF NOT EXISTS restaurant_table_outlet ON restaurant_table (tenant_id, outlet_id, status);

CREATE TABLE IF NOT EXISTS order_session (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL,
  outlet_id           text NOT NULL,
  table_id            text REFERENCES restaurant_table(id),         -- null for takeaway / delivery
  status              text NOT NULL DEFAULT 'open',                 -- 'open'|'closed'|'voided'
  pax                 int NOT NULL DEFAULT 1,
  opened_by           text NOT NULL,
  opened_at           timestamptz NOT NULL DEFAULT now(),
  closed_by           text,
  closed_at           timestamptz,
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_session_open
  ON order_session (tenant_id, table_id)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS order_session_outlet
  ON order_session (tenant_id, outlet_id, status);

-- Soft FK from pos_transaction → order_session. Existing rows have no session
-- (kiosk model). NULL means "direct transaction, no dine-in session".
ALTER TABLE pos_transaction
  ADD COLUMN IF NOT EXISTS session_id text REFERENCES order_session(id);
CREATE INDEX IF NOT EXISTS pos_transaction_session
  ON pos_transaction (session_id) WHERE session_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE ON restaurant_table, order_session TO kasiros_app;
REVOKE DELETE ON restaurant_table, order_session FROM kasiros_app;
GRANT SELECT ON restaurant_table, order_session TO kasiros_analytics;

ALTER TABLE restaurant_table ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_table FORCE  ROW LEVEL SECURITY;
ALTER TABLE order_session    ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_session    FORCE  ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON restaurant_table;
CREATE POLICY tenant_isolation ON restaurant_table
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON order_session;
CREATE POLICY tenant_isolation ON order_session
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
