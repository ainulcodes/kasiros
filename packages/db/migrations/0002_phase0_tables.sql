-- Phase 0 Sprint 1-2 baseline tables: product, audit_log, event_outbox, idempotency_records.
-- Types match TECHNICAL_DESIGN §4.2 (bytea hash chain, inet IP) and §4.3 (bytea request_hash, smallint status).

CREATE TABLE IF NOT EXISTS product (
  id          text NOT NULL PRIMARY KEY,
  tenant_id   text NOT NULL,
  sku         text NOT NULL,
  name        text NOT NULL,
  base_price  numeric(18, 4) NOT NULL,
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS product_tenant_sku ON product (tenant_id, sku);

CREATE TABLE IF NOT EXISTS audit_log (
  id            text         PRIMARY KEY,
  tenant_id     text         NOT NULL,
  actor_id      text         NOT NULL,
  actor_role    text         NOT NULL,
  action        text         NOT NULL,
  resource_type text         NOT NULL,
  resource_id   text         NOT NULL,
  diff          jsonb,
  ip            inet,
  user_agent    text,
  outlet_id     text,
  occurred_at   timestamptz  NOT NULL DEFAULT now(),
  prev_hash     bytea,
  hash          bytea        NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_log_tenant_occurred_at ON audit_log (tenant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS event_outbox (
  id           text         PRIMARY KEY,
  tenant_id    text         NOT NULL,
  type         text         NOT NULL,
  payload      jsonb        NOT NULL,
  occurred_at  timestamptz  NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE INDEX IF NOT EXISTS event_outbox_unpublished
  ON event_outbox (occurred_at)
  WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS idempotency_records (
  tenant_id        text         NOT NULL,
  key              text         NOT NULL,
  request_hash     bytea        NOT NULL,
  response_status  smallint     NOT NULL,
  response_body    jsonb        NOT NULL,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  expires_at       timestamptz  NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (tenant_id, key)
);

CREATE INDEX IF NOT EXISTS idempotency_records_expires_at ON idempotency_records (expires_at);
