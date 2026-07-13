-- TECHNICAL_DESIGN §7.3 — Master Barang hierarchy: department → category → subcategory.
-- Soft-deleted via deleted_at; uniqueness scoped per tenant + parent.

CREATE TABLE IF NOT EXISTS department (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS department_tenant_name
  ON department (tenant_id, name) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS category (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  department_id text NOT NULL REFERENCES department(id),
  name          text NOT NULL,
  sort_order    int  NOT NULL DEFAULT 0,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS category_tenant_dept_name
  ON category (tenant_id, department_id, name) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS subcategory (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  category_id text NOT NULL REFERENCES category(id),
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS subcategory_tenant_cat_name
  ON subcategory (tenant_id, category_id, name) WHERE deleted_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON department, category, subcategory TO kasiros_app;
GRANT SELECT ON department, category, subcategory TO kasiros_analytics;

ALTER TABLE department  ENABLE ROW LEVEL SECURITY; ALTER TABLE department  FORCE ROW LEVEL SECURITY;
ALTER TABLE category    ENABLE ROW LEVEL SECURITY; ALTER TABLE category    FORCE ROW LEVEL SECURITY;
ALTER TABLE subcategory ENABLE ROW LEVEL SECURITY; ALTER TABLE subcategory FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON department;
CREATE POLICY tenant_isolation ON department
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON category;
CREATE POLICY tenant_isolation ON category
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON subcategory;
CREATE POLICY tenant_isolation ON subcategory
  USING      (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
