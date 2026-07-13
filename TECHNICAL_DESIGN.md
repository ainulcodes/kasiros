# KasirOS — Technical Design Document

**Companion to:** `KasirOS_PRD_v2.1.md`
**Scope:** End-to-end technical implementation plan with deep drill-down on four engines:
Engine 1 (POS Core), Engine 2 (Inventory Intelligence), Engine 3 (Master Barang Enterprise), Engine 6 (Finance + Tax).

**Status:** v0.1 — Engineering blueprint, ready for sprint breakdown.

---

## 0. Executive Summary

KasirOS is a multi-tenant, offline-first F&B Operating System with hard latency SLAs (POS commit < 500 ms p95) and strict financial correctness requirements (auto-journal from POS, immutable audit trail, e-Faktur compliance). The system spans 10 functional engines and 9 AI modules. This document specifies the technical contract for the four highest-coupling engines — the ones that **must** be correct before anything else can be built on top.

**Three hard constraints drive every design choice in this doc:**

1. **POS must commit offline and sync without losing money** — every order, payment, void, and refund must reconcile to the same state on every device once connectivity returns.
2. **Inventory and Finance are downstream-coupled to POS** — a single POS commit must atomically produce a stock mutation and a journal entry. Eventual consistency between these is a fraud surface.
3. **Multi-tenancy is enforced at the database, not the application** — Postgres Row-Level Security is the single source of truth for tenant isolation. Application-level filtering is treated as a bug.

Everything else (AI, CRM, integrations) is built on this spine.

---

## 1. Stack Decisions & Rationale

The PRD specifies a stack (Next.js 15 + Fastify + Postgres + GCP). I'm keeping the macro choices but tightening three load-bearing decisions where the PRD is silent or weak.

### 1.1 Architecture: Hybrid Modular Monolith + Async Workers

**Decision.** A single Fastify API binary owns the hot path (POS, Inventory, Master, Finance, Auth). Heavy/async work (AI inference, PDF rendering, bulk imports, backups, scheduled reports) runs as separate Cloud Run services or Cloud Run Jobs, communicating via Cloud Pub/Sub topics.

**Why not pure microservices.** Distributed transactions across POS → Inventory → Finance would require sagas with compensation logic. For a 1–5 engineer team in Phase 1–3, this kills velocity and introduces fraud surfaces (compensating writes that get lost). One database, one transaction, one truth.

**Why not pure serverless.** Cloud Run scale-to-zero cold start is 800 ms–2 s on a Node.js bundle of this size. POS p95 SLA is 500 ms. Cold start alone violates the SLA. The hot path must run on always-warm instances (min-instances ≥ 2 per region).

**Topology:**

```
                     ┌──────────────────────────────────┐
   PWA / Flutter ───▶│  api  (Fastify, min-instances=2) │──┐
                     │   modules: pos, inventory,        │  │
                     │   master, finance, crm, hr, auth  │  │
                     └──────────────────────────────────┘  │
                                    │                      │
                                    ▼                      │
                           ┌──────────────────┐            │
                           │ Cloud SQL Postgres│           │
                           │  16 (HA, RLS)    │            │
                           └──────────────────┘            │
                                    │                      │
                       ┌────────────┴────────────┐         │
                       ▼                         ▼         │
              ┌─────────────────┐       ┌──────────────┐   │
              │ Memorystore     │       │ Cloud Pub/Sub│◀──┘
              │ Redis (cache,   │       └──────┬───────┘
              │ rate limit, ws) │              │
              └─────────────────┘              │
                                               ▼
                                ┌──────────────┴───────────────┐
                                │  Async workers (Cloud Run)   │
                                │  • ai-worker  (Vertex/OpenAI)│
                                │  • pdf-worker (Puppeteer)    │
                                │  • import-worker             │
                                │  • backup-worker             │
                                │  • report-scheduler          │
                                │  • webhook-dispatcher        │
                                └──────────────────────────────┘
```

**Hot-path budget per request (p95 target):**

| Stage | Budget | Notes |
|---|---|---|
| Edge → API | 30 ms | Cloud Load Balancer + Cloud Armor |
| Auth + tenant resolve | 15 ms | JWT verify locally, tenant from claim, no DB roundtrip |
| Business logic | 100 ms | Single Postgres transaction, ≤ 4 statements |
| DB I/O (Postgres) | 80 ms | Indexed reads, writes within tx |
| Serialization | 20 ms | Zod-validated, no reflection |
| Network return | 30 ms | |
| **Subtotal** | **275 ms** | Leaves 225 ms slack for tail |

### 1.2 ORM: Drizzle ORM

**Decision.** Drizzle ORM, not Prisma.

This is the most important non-obvious call in this document. Prisma is the popular default; for KasirOS specifically it is the wrong default.

| Criterion | Prisma | Drizzle | Winner |
|---|---|---|---|
| Postgres RLS support | Hacky — requires `$extends` middleware injecting `SET LOCAL app.tenant_id` per query, easy to forget | Native — `pgPolicy()` first-class in schema, RLS becomes part of migration | **Drizzle** |
| Hot-path overhead | ~3–5 ms per query (engine + serialization) | ~0.2 ms (thin wrapper over `pg`) | **Drizzle** |
| Schema scale | Single `schema.prisma` becomes 5k+ lines and unworkable for 200+ tables | TypeScript modules — split per engine, compose | **Drizzle** |
| Complex finance queries (window functions, CTEs, recursive joins) | Forced into `$queryRaw` — escapes type safety | First-class typed SQL builder + raw escape hatch | **Drizzle** |
| Migrations | `prisma migrate` excellent | `drizzle-kit` good, but newer | Prisma slightly |
| DX / autocomplete | Best in class | Very good, slightly more verbose | Prisma slightly |
| Team familiarity (typical Indonesian Node.js dev) | High | Lower (mitigable with onboarding) | Prisma |

**The decisive factor is RLS.** With ~50 tables holding tenant data, every Prisma query needs the tenant context injected by middleware. Miss one — for example in a bulk import worker — and one tenant sees another tenant's data. With Drizzle + `pgPolicy()`, the policy is enforced by Postgres regardless of what the application does. Defense in depth is non-negotiable for a multi-tenant financial system.

**Mitigation for the DX gap:** wrap common patterns (paginated list, soft-deleted query, tenant-scoped insert) in shared helpers in `packages/db`.

### 1.3 Schema-first with Zod + drizzle-zod + OpenAPI

**Single source of truth flow:**

```
Drizzle schema (TS) ──┬──▶ drizzle-zod ──▶ Zod schemas ──▶ Fastify route schemas
                     │                                  └──▶ OpenAPI 3.1 (auto-generated)
                     └──▶ drizzle-kit ──▶ SQL migrations
```

A column added in Drizzle propagates to Zod, to runtime validation, to OpenAPI, to the generated TypeScript client used by the Next.js web and Flutter mobile (via `openapi-typescript-codegen`). One change, one PR, one deploy.

### 1.4 ID Strategy: ULID

**Decision.** Use ULID (`01J...`) as the primary identifier for all user-facing entities. UUID v7 acceptable as alternative; never UUID v4 for high-volume tables.

**Why.** ULIDs are time-sorted, so B-tree index pages stay hot; UUID v4 randomly scatters writes and pessimizes index locality. For a transaction table that takes 100k inserts/day per outlet, this matters.

**Storage.** `text` (26 chars) — not `uuid`. Drizzle: `text('id').$defaultFn(() => ulid()).primaryKey()`.

### 1.5 Money Handling

**Decision.** All monetary columns are `numeric(18, 4)`. Application-side math uses `dinero.js` v2 with currency `IDR` (zero decimals for display, four decimals internally for line-item math like `qty × unit_price` where qty can be 0.0125 kg).

**Forbidden:** `float`, `double`, `real`, `number` for money. ESLint rule + code review enforce this.

**Rounding rule:** Bankers' rounding at line-item level, then sum, then final round per outlet rounding setting (configured in the outlet table — `null`, `100`, or `500` IDR).

### 1.6 Time Handling

- All timestamps stored as `timestamptz` in UTC.
- Application timezone for business-logic boundaries (shift open/close, daily revenue cutoff, period close): `Asia/Jakarta` (`WIB`, UTC+7).
- A "day" in reports is `[00:00 WIB, 24:00 WIB)` for that tenant — never UTC.
- Each tenant configures their fiscal day cutoff (default 00:00, but 24-hour outlets like night cafés often use 06:00).

### 1.7 API Style: REST + OpenAPI 3.1

Confirmed per user choice. Conventions:

- `GET /v2/{resource}` returns paginated list `{ data: [], pagination: { cursor, hasMore } }`. Cursor-based, never offset.
- `POST /v2/{resource}` creates; idempotency required via `Idempotency-Key` header for any endpoint that produces money or stock movement.
- `PATCH` partial update; `PUT` full replace; we use `PATCH` for everything user-driven.
- `DELETE` is always soft delete (`deleted_at`) except for media files (which delete from GCS via lifecycle).
- Versioning in URL (`/v2/`); breaking changes bump the version. Within a version we add fields, never remove.
- All money fields serialized as strings: `"12500.00"`, never `12500`. Avoids JS number precision loss.
- All money fields explicitly carry currency: `{ amount: "12500.00", currency: "IDR" }`.

---

## 2. Multi-Tenancy & Row-Level Security

### 2.1 Strategy: Single DB, Single Schema, RLS-Enforced

Per PRD §2.3 — **Row-Level Security**, not schema-per-tenant or DB-per-tenant. Every tenant-owned table has a `tenant_id text not null` column. Every query — including from background workers — runs under a Postgres session variable that scopes reads/writes to one tenant.

```sql
-- One time per connection (set by Fastify hook before every request)
SET LOCAL app.tenant_id = '01J...';

-- Every tenant table has this policy
CREATE POLICY tenant_isolation ON transactions
  USING (tenant_id = current_setting('app.tenant_id'))
  WITH CHECK (tenant_id = current_setting('app.tenant_id'));

ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions FORCE ROW LEVEL SECURITY;
```

Notes:
- `FORCE ROW LEVEL SECURITY` makes the policy apply to the table owner too — without this, a migration accidentally running as table owner bypasses RLS.
- The application connects as a non-superuser role (`kasiros_app`) which has no `BYPASSRLS`. Background workers that need cross-tenant aggregation (analytics, AI training) connect as a separate role (`kasiros_analytics`) with explicit, audited access.
- `SET LOCAL` is per-transaction. Connection pooling is fine: each `pg` checkout starts a transaction, sets the tenant, runs the query, commits, releases. Drizzle's transaction wrapper handles this.

### 2.2 The Cross-Tenant Workers Problem

Some workers must read across tenants:
- AI training (proprietary data per tenant, but model serves many)
- Backup orchestrator
- Platform-level monitoring

These run as the `kasiros_analytics` role with `BYPASSRLS` and an explicit `tenant_id IN (...)` filter in every query. PR review on this role's code is mandatory and requires a security reviewer sign-off.

### 2.3 Tenant Provisioning

A new tenant signup triggers a Cloud Workflow:

1. Insert into `tenants` table.
2. Insert default reference data (units, categories, default CoA, default tax 11%).
3. Provision GCS buckets: `kasiros-media-{tenant_id}`, `kasiros-backup-{tenant_id}`.
4. Create the first OWNER user, send invitation email.
5. Schedule the daily 02:00 backup job (Cloud Scheduler).

Idempotent. If step 4 fails, retrying the workflow is safe.

### 2.4 The "Tenant Header" Bug

A subtle attack: a logged-in user from Tenant A sends a request with header `X-Tenant-Id: B`. The application must **never** trust client-supplied tenant IDs.

Rule: tenant ID is derived **only** from the verified JWT claim `tid`, never from headers, query params, or request body. The Fastify hook that sets `app.tenant_id` reads the JWT, not the request.

---

## 3. Repository Layout

Monorepo with pnpm workspaces and Turbo.

```
kasiros/
├── apps/
│   ├── web/                     # Next.js 15 App Router (PWA)
│   │   ├── app/
│   │   ├── lib/                 # client, hooks, offline IndexedDB layer
│   │   ├── public/manifest.json # PWA manifest
│   │   └── service-worker.ts    # Workbox-generated
│   ├── api/                     # Fastify 5 monolith
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── pos/
│   │   │   │   ├── inventory/
│   │   │   │   ├── master/
│   │   │   │   ├── finance/
│   │   │   │   ├── crm/
│   │   │   │   ├── hr/
│   │   │   │   ├── procurement/
│   │   │   │   └── reports/
│   │   │   ├── plugins/         # Fastify plugins (auth, rls, audit, idempotency)
│   │   │   ├── lib/             # Cross-cutting (events, errors, money, time)
│   │   │   └── server.ts
│   │   └── Dockerfile
│   ├── mobile/                  # Flutter (later phase)
│   ├── ai-worker/               # Cloud Run service consuming Pub/Sub
│   ├── pdf-worker/              # Puppeteer in Cloud Run
│   ├── import-worker/           # Cloud Run Job for bulk import
│   ├── backup-worker/           # Cloud Run Job, triggered by Cloud Scheduler
│   └── webhook-dispatcher/      # Outbound webhook delivery with retries
├── packages/
│   ├── db/                      # Drizzle schemas (split per module), migrations
│   │   ├── schema/
│   │   │   ├── tenant.ts
│   │   │   ├── auth.ts
│   │   │   ├── pos.ts
│   │   │   ├── inventory.ts
│   │   │   ├── master.ts
│   │   │   ├── finance.ts
│   │   │   └── ...
│   │   ├── migrations/
│   │   ├── policies.ts          # All RLS policies in one file
│   │   └── seed/
│   ├── contracts/               # Zod schemas + OpenAPI generation
│   ├── sdk/                     # Generated client (consumed by web + mobile)
│   ├── ui/                      # shadcn/ui component library
│   ├── eslint-config/
│   └── tsconfig/
├── infra/
│   ├── terraform/               # GCP resources (Cloud SQL, Run, Pub/Sub, GCS, IAM)
│   ├── cloudbuild/              # Cloud Build pipelines
│   └── workflows/               # Cloud Workflows YAML
├── docs/
│   ├── architecture/            # ADRs (Architecture Decision Records)
│   ├── runbooks/                # Operational runbooks (incident, backup-restore, etc.)
│   └── api/                     # OpenAPI specs and rendered docs
├── pnpm-workspace.yaml
├── turbo.json
└── package.json
```

**Module boundaries are enforced** by ESLint `no-restricted-imports`:

```json
{
  "rules": {
    "no-restricted-imports": ["error", {
      "patterns": [
        { "group": ["@/modules/*/internal/*"], "message": "Use the module's public API only." }
      ]
    }]
  }
}
```

Each module exposes a thin public API (`index.ts`) and keeps the rest internal. This is the invariant that makes future microservice extraction cheap if/when needed.

---

## 4. Cross-Cutting Concerns

### 4.1 Authentication & Authorization

**AuthN.** Self-hosted email + password (scrypt PHC hash, per-account lockout, anti-enumeration). `POST /v1/auth/login` returns an HS256 JWT signed with `JWT_SECRET`. Claims set at login:
```json
{
  "sub": "01J...uid",
  "tid": "01J...tenantId",
  "rol": ["OWNER"],
  "out": ["01J...outletA", "01J...outletB"]
}
```
Tokens expire in 1 hour. Refresh tokens (30 days) are stored as HttpOnly cookies for web, secure storage for mobile.

**AuthZ.** Permission check is a function of `(role, action, resource)`. Permissions are defined as a static matrix in `packages/contracts/permissions.ts`, derived from PRD §22.2:

```ts
export const permissions = {
  'pos.transaction.create': ['OWNER', 'ADMIN', 'SUPERVISOR', 'KASIR'],
  'pos.transaction.void':   ['OWNER', 'ADMIN', 'SUPERVISOR'],
  'pos.transaction.refund': ['OWNER', 'ADMIN', 'SUPERVISOR'],
  'master.product.write':   ['OWNER', 'ADMIN', 'INVENTORY'],
  'finance.report.read':    ['OWNER', 'ADMIN', 'FINANCE'],
  'backup.create':          ['OWNER', 'ADMIN'],
  // ...full matrix
} as const;
```

Fastify decorator:
```ts
fastify.post('/v2/transactions', { preHandler: requirePermission('pos.transaction.create') }, handler);
```

**Outlet scoping.** A SUPERVISOR may have access to outlets `[A, B]` but not `C`. The `out` claim is intersected with the request's outlet target; mismatch → 403.

**MFA.** OWNER and ADMIN must enroll TOTP. Login flow returns a partial session that requires TOTP verification before the full session is issued.

### 4.2 Audit Log (Hash-Chained, Immutable)

PRD §10.1.3 requires an immutable, hash-chained audit log for fraud forensics.

```sql
CREATE TABLE audit_log (
  id            text         PRIMARY KEY,                         -- ULID
  tenant_id     text         NOT NULL,
  actor_id      text         NOT NULL,                            -- user ULID
  actor_role    text         NOT NULL,
  action        text         NOT NULL,                            -- 'pos.transaction.create'
  resource_type text         NOT NULL,                            -- 'transaction'
  resource_id   text         NOT NULL,
  diff          jsonb,                                            -- {before, after} or null for inserts
  ip            inet,
  user_agent    text,
  outlet_id     text,
  occurred_at   timestamptz  NOT NULL DEFAULT now(),
  prev_hash     bytea,                                            -- SHA-256 of previous row
  hash          bytea        NOT NULL                             -- SHA-256(prev_hash || canonical_json(this row without hash))
);

-- Append-only enforcement
REVOKE UPDATE, DELETE ON audit_log FROM kasiros_app;
```

A trigger on insert computes `hash`, enforcing that `prev_hash` matches the latest row for that tenant. Tampering attempts (rare, since UPDATE/DELETE are denied) break the chain and are detectable by a daily verification job that re-hashes the chain and compares to a hash committed to GCS Object Lock.

### 4.3 Idempotency

Any state-mutating endpoint (POST/PATCH/DELETE) accepts an `Idempotency-Key` header. The pair `(tenant_id, idempotency_key)` is stored in `idempotency_records` with the response payload and TTL of 24 hours. Replays return the cached response. This is non-negotiable for offline → online sync (the same transaction may be sent twice when the network flaps).

```sql
CREATE TABLE idempotency_records (
  tenant_id        text         NOT NULL,
  key              text         NOT NULL,
  request_hash     bytea        NOT NULL,
  response_status  smallint     NOT NULL,
  response_body    jsonb        NOT NULL,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  expires_at       timestamptz  NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (tenant_id, key)
);
```

If a replay arrives with a different `request_hash`, return 409 `idempotency_key_conflict`.

### 4.4 Event Bus

Every state change in the monolith publishes a domain event to Pub/Sub for async consumers. The bus carries:

```ts
type DomainEvent = {
  id: string;                     // ULID
  type: string;                   // 'pos.transaction.committed'
  tenant_id: string;
  occurred_at: string;            // ISO 8601 UTC
  actor_id: string;
  payload: Record<string, unknown>;
  trace_id: string;               // OpenTelemetry trace
};
```

Events are published in the **same Postgres transaction** as the domain write, using the **outbox pattern**:

```sql
CREATE TABLE event_outbox (
  id           text         PRIMARY KEY,
  tenant_id    text         NOT NULL,
  type         text         NOT NULL,
  payload      jsonb        NOT NULL,
  occurred_at  timestamptz  NOT NULL DEFAULT now(),
  published_at timestamptz                         -- NULL until pushed to Pub/Sub
);
```

A relay process polls `event_outbox WHERE published_at IS NULL`, publishes to Pub/Sub, then marks `published_at`. Guarantees: at-least-once delivery with no duplicates within the database.

### 4.5 Error Model

All errors return:
```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Stok bahan baku 'Daging Sapi' tidak cukup untuk pesanan ini.",
    "message_en": "Insufficient stock for ingredient 'Beef'.",
    "details": { "ingredient_id": "01J...", "required": "0.5", "available": "0.2" },
    "trace_id": "00-..."
  }
}
```

Error codes are stable contracts in `packages/contracts/errors.ts`. New codes are additive.

### 4.6 Observability

- **Logs:** Structured JSON to stdout; Cloud Logging ingests; correlated by `trace_id`.
- **Metrics:** OpenTelemetry to Cloud Monitoring. Required custom metrics:
  - `pos.transaction.commit.duration_ms` (histogram)
  - `pos.sync.queue.size` (gauge per device)
  - `inventory.stock.adjustment.count` (counter)
  - `finance.journal.imbalance.count` (counter — should always be zero)
- **Traces:** OpenTelemetry, tail-sampled at 10%. Force-sample on errors.
- **SLO dashboard:** POS commit p95, P&L generation p95, sync lag p99, RLS bypass attempts (alert on any).

### 4.7 Rate Limiting

Token bucket in Redis, scoped by `(tenant_id, user_id, route_class)`:

| Class | Limit |
|---|---|
| Auth (`/auth/*`) | 10 req / min / IP |
| POS hot path | 1000 req / min / user (kasir realistic peak) |
| Reports | 30 req / min / user |
| Public API (`Authorization: Bearer pat_*`) | tier-based (Starter 1k/h, Pro 10k/h) |
| Media upload | 10 req / min / user |

429 includes `Retry-After` header.

### 4.8 Configuration

Twelve-factor: env vars only. Secrets via Google Secret Manager, mounted as env at Cloud Run startup. No `.env` files in production. Local dev uses `.env.local` (git-ignored).

---

## 5. Operational Foundation

### 5.1 Database Operations

- Cloud SQL Postgres 16, regional HA, automated backups (Cloud SQL native, in addition to KasirOS application-level backup of §19).
- Read replica in same region (asia-southeast2) for analytics/reports — connection string `DATABASE_URL_RO`.
- PgBouncer in front of Cloud SQL (transaction pooling, max 200 client connections per Cloud Run instance, 50 server connections).
- Migrations: `drizzle-kit generate` → reviewed in PR → `drizzle-kit migrate` runs as a Cloud Run Job before each deploy (idempotent).
- Schema changes follow the **expand-contract** pattern: add new columns nullable → backfill → switch reads → switch writes → drop old. Never break an in-flight version.

### 5.2 Deployment

- Cloud Build on push to `main` → image to Artifact Registry → deploy to staging → smoke tests → manual approval → blue/green to production via Cloud Run revisions and traffic split (10% → 50% → 100%).
- Rollback: traffic split back to previous revision in < 30 seconds. Database migrations are forward-only; rollback works because expand-contract makes new code readable from old schema.

### 5.3 Disaster Recovery

| Scenario | Detection | Response | RTO | RPO |
|---|---|---|---|---|
| Cloud Run instance crash | Liveness probe | Auto-replaced by Cloud Run | 30 s | 0 |
| AZ failure | Cloud Run autoplaces | Cross-AZ continues | 1 min | 0 |
| Region failure (asia-southeast2) | External monitoring | Manual failover to asia-southeast1 (read replica promote) | 1 hour | < 5 min |
| Data corruption (logical) | Daily integrity check | Restore from PITR Cloud SQL backup | 1 hour | 6 hours (worst case) |
| Tenant data deletion (operator error) | User report or audit alert | Restore tenant slice from app-level backup (PRD §19) | 1 hour | 24 hours |

---

## 6. Engine 1 — POS Core (Drill-Down)

The POS hot path is the spine. Every other engine reads from or reacts to it. This section specifies the data model, state machines, every endpoint, the offline-first sync protocol, the KDS protocol, and the failure modes.

### 6.1 Domain Model

Three concepts are easy to conflate; keep them distinct.

| Concept | Meaning | Lifetime |
|---|---|---|
| **Order Session** | One dining session at one table (or one delivery, one takeaway). Customer-facing. Can split into multiple bills. | Open until all bills are paid or session is voided. |
| **Transaction** | A single financial document (one bill). Has its own items, payments, taxes, totals. The thing that becomes a row in the financial books. | Open → Paid → Closed (or Voided). Immutable once Closed. |
| **KDS Ticket** | A printed/displayed work order to the kitchen. Items grouped by station. | New → In Progress → Bumped (ready) → Served. |

Relationship: an `order_session` has 1..N `transactions` (split bill); a `transaction` produces 0..N `kds_tickets` (one per kitchen station); each KDS ticket has 1..N items.

### 6.2 ERD

```
┌────────────┐        ┌────────────┐        ┌──────────────┐
│  outlet    │◀───────│   shift    │───────▶│   user       │
└────────────┘        └────────────┘        └──────────────┘
       │                    │
       │                    ▼
       │            ┌──────────────┐
       │            │ order_session│
       │            └──────┬───────┘
       │                   │ 1..N
       │                   ▼
       │            ┌──────────────┐         ┌────────────┐
       └───────────▶│ transaction  │────────▶│  customer  │
                    └──────┬───────┘         └────────────┘
                       │   │   │
              ┌────────┘   │   └─────────┐
              ▼            ▼             ▼
      ┌─────────────┐ ┌─────────┐ ┌─────────────┐
      │transaction_ │ │ payment │ │ kds_ticket  │
      │   item      │ └─────────┘ └─────┬───────┘
      └──────┬──────┘                   │
             ▼                          ▼
      ┌─────────────┐           ┌──────────────────┐
      │transaction_ │           │ kds_ticket_item  │
      │ item_modi-  │           └──────────────────┘
      │ fier        │
      └─────────────┘
```

Auxiliary tables: `restaurant_table`, `table_layout`, `void_log`, `refund`, `hold_order`, `receipt`, `cash_drawer_movement`.

### 6.3 DDL — POS Schema

Conventions: `tenant_id` and the corresponding RLS policy are present on every table; for brevity I'll show them once on `transaction` and abbreviate on others. Soft delete via `deleted_at timestamptz` is present on master-style tables but **never** on transactional tables (a transaction is voided, not deleted).

```sql
-- ───────────────────────── Outlets, layouts, tables ─────────────────────────

CREATE TABLE outlet (
  id                  text         PRIMARY KEY,
  tenant_id           text         NOT NULL,
  code                text         NOT NULL,                              -- 'JKT-MTG-01'
  name                text         NOT NULL,
  timezone            text         NOT NULL DEFAULT 'Asia/Jakarta',
  fiscal_day_cutoff   time         NOT NULL DEFAULT '00:00',
  default_tax_rate    numeric(5,2) NOT NULL DEFAULT 11.00,
  service_charge_pct  numeric(5,2)          DEFAULT 0,
  rounding_strategy   text                  DEFAULT NULL,                 -- '100', '500', NULL
  rounding_direction  text                  DEFAULT 'down',               -- 'down' | 'nearest'
  currency            text         NOT NULL DEFAULT 'IDR',
  status              text         NOT NULL DEFAULT 'active',
  config              jsonb        NOT NULL DEFAULT '{}'::jsonb,           -- printer config, KDS stations, etc.
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  UNIQUE (tenant_id, code)
);

CREATE TABLE table_layout (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  outlet_id   text NOT NULL REFERENCES outlet(id),
  name        text NOT NULL,                                      -- 'Indoor', 'Rooftop', 'VIP'
  layout_json jsonb NOT NULL,                                     -- canvas geometry
  sort_order  int  NOT NULL DEFAULT 0
);

CREATE TABLE restaurant_table (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL,
  outlet_id    text NOT NULL REFERENCES outlet(id),
  layout_id    text REFERENCES table_layout(id),
  label        text NOT NULL,                                     -- 'A1', 'VIP-3', 'Bar-1'
  capacity     int  NOT NULL DEFAULT 4,
  qr_token     text UNIQUE,                                       -- for self-order QR (PRD §3.2.1)
  status       text NOT NULL DEFAULT 'available',                 -- enum below
  geometry     jsonb,                                              -- {x, y, w, h, shape}
  current_session_id text,                                        -- shortcut, FK soft (avoid cycle)
  UNIQUE (tenant_id, outlet_id, label)
);
-- status: available | occupied | reserved | dirty | blocked

-- ───────────────────────── Shifts ─────────────────────────

CREATE TABLE shift (
  id              text         PRIMARY KEY,
  tenant_id       text         NOT NULL,
  outlet_id       text         NOT NULL REFERENCES outlet(id),
  user_id         text         NOT NULL,                          -- the cashier
  status          text         NOT NULL DEFAULT 'open',           -- 'open' | 'closed'
  opened_at       timestamptz  NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  opening_float   numeric(18,4) NOT NULL DEFAULT 0,               -- cash in drawer at start
  cash_counted    numeric(18,4),                                   -- cash counted at close
  cash_expected   numeric(18,4),                                   -- system-computed expected cash
  variance        numeric(18,4),                                   -- counted - expected
  variance_reason text,
  closed_report   jsonb                                            -- snapshot of metrics at close
);

CREATE INDEX shift_open_per_user ON shift(tenant_id, outlet_id, user_id) WHERE status = 'open';
-- Enforced at app: only one open shift per (outlet, user).

-- ───────────────────────── Order session ─────────────────────────

CREATE TABLE order_session (
  id              text         PRIMARY KEY,
  tenant_id       text         NOT NULL,
  outlet_id       text         NOT NULL REFERENCES outlet(id),
  table_id        text         REFERENCES restaurant_table(id),
  order_type      text         NOT NULL,                           -- 'dine_in' | 'takeaway' | 'delivery' | 'preorder'
  delivery_platform text,                                          -- 'gofood' | 'grabfood' | 'shopeefood' | NULL
  pax             int          NOT NULL DEFAULT 1,
  opened_by       text         NOT NULL,                            -- user_id
  opened_at       timestamptz  NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  status          text         NOT NULL DEFAULT 'open',             -- 'open' | 'closed' | 'voided'
  notes           text
);

-- ───────────────────────── Transactions ─────────────────────────

CREATE TABLE transaction (
  id                  text         PRIMARY KEY,                    -- ULID, also serves as idempotency key
  tenant_id           text         NOT NULL,
  outlet_id           text         NOT NULL REFERENCES outlet(id),
  shift_id            text         NOT NULL REFERENCES shift(id),
  session_id          text         REFERENCES order_session(id),
  customer_id         text,
  receipt_number      text         NOT NULL,                       -- per-outlet sequential, formatted '20260507-MTG-00123'
  status              text         NOT NULL DEFAULT 'open',        -- 'open' | 'paid' | 'closed' | 'voided' | 'refunded' | 'partial_refunded'
  order_type          text         NOT NULL,
  pax                 int          NOT NULL DEFAULT 1,
  subtotal            numeric(18,4) NOT NULL DEFAULT 0,            -- sum of line totals before tax/sc/discount
  discount_total      numeric(18,4) NOT NULL DEFAULT 0,            -- transaction-level discount
  service_charge      numeric(18,4) NOT NULL DEFAULT 0,
  tax_total           numeric(18,4) NOT NULL DEFAULT 0,
  rounding            numeric(18,4) NOT NULL DEFAULT 0,
  gratuity            numeric(18,4) NOT NULL DEFAULT 0,
  grand_total         numeric(18,4) NOT NULL DEFAULT 0,            -- final amount due
  paid_total          numeric(18,4) NOT NULL DEFAULT 0,
  change_due          numeric(18,4) NOT NULL DEFAULT 0,
  currency            text         NOT NULL DEFAULT 'IDR',
  notes               text,
  opened_at           timestamptz  NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  closed_at           timestamptz,
  voided_at           timestamptz,
  voided_by           text,
  void_reason         text,
  void_approved_by    text,
  device_id           text,                                         -- the POS device that committed
  source              text         NOT NULL DEFAULT 'pos',          -- 'pos' | 'qr_self_order' | 'gofood' | 'grabfood' | 'api'
  created_at          timestamptz  NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, outlet_id, receipt_number)
);

ALTER TABLE transaction ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transaction
  USING (tenant_id = current_setting('app.tenant_id'))
  WITH CHECK (tenant_id = current_setting('app.tenant_id'));

CREATE INDEX transaction_outlet_paid_at ON transaction(tenant_id, outlet_id, paid_at DESC) WHERE status IN ('paid','closed','partial_refunded');
CREATE INDEX transaction_shift ON transaction(shift_id);
CREATE INDEX transaction_status_open ON transaction(tenant_id, outlet_id) WHERE status = 'open';
CREATE INDEX transaction_customer ON transaction(customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE transaction_item (
  id              text         PRIMARY KEY,
  transaction_id  text         NOT NULL REFERENCES transaction(id) ON DELETE RESTRICT,
  tenant_id       text         NOT NULL,
  product_id      text         NOT NULL,                           -- snapshot, FK to master.product
  variant_id      text,
  sku             text         NOT NULL,                           -- snapshot
  name            text         NOT NULL,                           -- snapshot at time of sale
  qty             numeric(12,4) NOT NULL,
  unit            text         NOT NULL,
  unit_price      numeric(18,4) NOT NULL,                          -- snapshot, before discount/tax
  line_subtotal   numeric(18,4) NOT NULL,                          -- qty * unit_price
  line_discount   numeric(18,4) NOT NULL DEFAULT 0,
  tax_rate        numeric(5,2)  NOT NULL DEFAULT 0,
  tax_inclusive   boolean       NOT NULL DEFAULT true,
  tax_amount      numeric(18,4) NOT NULL DEFAULT 0,
  line_total      numeric(18,4) NOT NULL,                          -- final per line
  hpp_unit        numeric(18,4),                                   -- snapshot of COGS at sale time, populated post-commit
  notes           text,                                             -- 'tanpa bawang', 'pedas level 3'
  station_id      text,                                             -- KDS station
  status          text         NOT NULL DEFAULT 'active',          -- 'active' | 'voided'
  voided_at       timestamptz,
  voided_by       text,
  void_reason     text,
  void_approved_by text,
  parent_item_id  text,                                             -- for combo/bundle children
  sort_order      int          NOT NULL DEFAULT 0
);

CREATE INDEX transaction_item_tx ON transaction_item(transaction_id);

CREATE TABLE transaction_item_modifier (
  id                   text         PRIMARY KEY,
  transaction_item_id  text         NOT NULL REFERENCES transaction_item(id) ON DELETE CASCADE,
  attribute_group_id   text         NOT NULL,
  attribute_value_id   text         NOT NULL,
  name_snapshot        text         NOT NULL,                      -- 'Oat Milk'
  price_modifier       numeric(18,4) NOT NULL DEFAULT 0
);

-- ───────────────────────── Payments (split-payment capable) ─────────────────────────

CREATE TABLE payment (
  id                  text         PRIMARY KEY,
  transaction_id      text         NOT NULL REFERENCES transaction(id),
  tenant_id           text         NOT NULL,
  method              text         NOT NULL,                       -- 'cash' | 'qris' | 'card' | 'ewallet' | 'va' | 'bnpl' | 'voucher' | 'point' | 'house_account'
  provider            text,                                         -- 'midtrans' | 'xendit' | 'gopay' | 'ovo' | ...
  amount              numeric(18,4) NOT NULL,
  currency            text         NOT NULL DEFAULT 'IDR',
  fx_rate             numeric(18,8) NOT NULL DEFAULT 1,             -- if foreign currency
  amount_idr          numeric(18,4) NOT NULL,                       -- always recorded in tenant base currency
  reference           text,                                         -- gateway reference / RRN / approval code
  card_last4          text,
  ewallet_phone_masked text,
  status              text         NOT NULL DEFAULT 'pending',     -- 'pending' | 'authorized' | 'settled' | 'failed' | 'voided' | 'refunded'
  authorized_at       timestamptz,
  settled_at          timestamptz,
  failed_at           timestamptz,
  failure_reason      text,
  raw_response        jsonb,                                         -- gateway raw payload (for forensics)
  created_at          timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX payment_tx ON payment(transaction_id);
CREATE INDEX payment_provider_ref ON payment(provider, reference) WHERE reference IS NOT NULL;

-- ───────────────────────── Refunds ─────────────────────────

CREATE TABLE refund (
  id                       text         PRIMARY KEY,
  tenant_id                text         NOT NULL,
  transaction_id           text         NOT NULL REFERENCES transaction(id),
  refund_type              text         NOT NULL,                       -- 'full' | 'partial' | 'item_return'
  reason                   text         NOT NULL,
  total_amount             numeric(18,4) NOT NULL,
  refunded_to_method       text         NOT NULL,                       -- defaults to original payment method
  refunded_payment_id      text         REFERENCES payment(id),         -- if refund issued against specific payment
  approved_by              text         NOT NULL,
  performed_by             text         NOT NULL,
  occurred_at              timestamptz  NOT NULL DEFAULT now(),
  notes                    text
);

CREATE TABLE refund_item (
  id                       text         PRIMARY KEY,
  refund_id                text         NOT NULL REFERENCES refund(id) ON DELETE CASCADE,
  transaction_item_id      text         NOT NULL REFERENCES transaction_item(id),
  qty                      numeric(12,4) NOT NULL,                       -- partial qty refund supported
  amount                   numeric(18,4) NOT NULL,
  return_to_stock          boolean      NOT NULL DEFAULT true             -- triggers inventory mutation
);

-- ───────────────────────── Voids ─────────────────────────

CREATE TABLE void_log (
  id                       text         PRIMARY KEY,
  tenant_id                text         NOT NULL,
  scope                    text         NOT NULL,                       -- 'item' | 'transaction'
  transaction_id           text         NOT NULL REFERENCES transaction(id),
  transaction_item_id      text         REFERENCES transaction_item(id),
  reason                   text         NOT NULL,
  performed_by             text         NOT NULL,
  approved_by              text,                                         -- supervisor PIN
  occurred_at              timestamptz  NOT NULL DEFAULT now(),
  device_id                text
);

-- ───────────────────────── Hold Orders ─────────────────────────

CREATE TABLE hold_order (
  id                  text         PRIMARY KEY,
  tenant_id           text         NOT NULL,
  outlet_id           text         NOT NULL REFERENCES outlet(id),
  shift_id            text         NOT NULL REFERENCES shift(id),
  user_id             text         NOT NULL,
  label               text,                                              -- 'Pak Budi - Meja 4'
  cart_snapshot       jsonb        NOT NULL,                             -- the unsaved order
  held_at             timestamptz  NOT NULL DEFAULT now(),
  resumed_at          timestamptz,
  resumed_into_tx_id  text,
  released_at         timestamptz                                         -- if released without resume
);

-- ───────────────────────── Cash drawer movements ─────────────────────────

CREATE TABLE cash_drawer_movement (
  id           text         PRIMARY KEY,
  tenant_id    text         NOT NULL,
  shift_id     text         NOT NULL REFERENCES shift(id),
  type         text         NOT NULL,                              -- 'open_float' | 'sale' | 'change' | 'refund' | 'paid_in' | 'paid_out' | 'drop' | 'close'
  amount       numeric(18,4) NOT NULL,
  reference    text,                                                 -- transaction_id, refund_id, or free text
  reason       text,
  occurred_at  timestamptz  NOT NULL DEFAULT now(),
  user_id      text         NOT NULL
);

-- ───────────────────────── Kitchen Display System ─────────────────────────

CREATE TABLE kds_station (
  id        text PRIMARY KEY,
  tenant_id text NOT NULL,
  outlet_id text NOT NULL REFERENCES outlet(id),
  name      text NOT NULL,                                          -- 'Grill', 'Bar', 'Cold Kitchen'
  printer_config jsonb,
  sort_order int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, outlet_id, name)
);

CREATE TABLE kds_ticket (
  id              text         PRIMARY KEY,
  tenant_id       text         NOT NULL,
  outlet_id       text         NOT NULL,
  station_id      text         NOT NULL REFERENCES kds_station(id),
  transaction_id  text         NOT NULL REFERENCES transaction(id),
  ticket_number   int          NOT NULL,                            -- per-station-per-day counter
  status          text         NOT NULL DEFAULT 'new',              -- 'new' | 'in_progress' | 'bumped' | 'recalled' | 'served' | 'voided'
  table_label     text,
  pax             int,
  priority        boolean      NOT NULL DEFAULT false,
  fired_at        timestamptz  NOT NULL DEFAULT now(),
  bumped_at       timestamptz,
  served_at       timestamptz,
  notes           text
);

CREATE INDEX kds_ticket_active ON kds_ticket(tenant_id, outlet_id, station_id, fired_at)
  WHERE status IN ('new','in_progress');

CREATE TABLE kds_ticket_item (
  id              text         PRIMARY KEY,
  ticket_id       text         NOT NULL REFERENCES kds_ticket(id) ON DELETE CASCADE,
  tenant_id       text         NOT NULL,
  transaction_item_id text     NOT NULL REFERENCES transaction_item(id),
  name_snapshot   text         NOT NULL,
  qty             numeric(12,4) NOT NULL,
  modifiers_text  text,                                              -- '+Oat Milk, no sugar, pedas 3'
  notes           text,
  status          text         NOT NULL DEFAULT 'pending',           -- 'pending' | 'cooking' | 'ready' | 'served' | 'voided'
  marked_at       timestamptz,
  station_id      text         NOT NULL                              -- denormalized for quick filter
);

-- ───────────────────────── Receipts ─────────────────────────

CREATE TABLE receipt (
  id              text         PRIMARY KEY,
  tenant_id       text         NOT NULL,
  transaction_id  text         NOT NULL REFERENCES transaction(id),
  format          text         NOT NULL,                             -- 'thermal_58mm' | 'thermal_80mm' | 'pdf' | 'email_html' | 'whatsapp'
  delivery        text         NOT NULL,                             -- 'print' | 'email' | 'whatsapp' | 'sms'
  destination     text,                                                -- email, phone number
  rendered_at     timestamptz  NOT NULL DEFAULT now(),
  delivery_status text         NOT NULL DEFAULT 'pending',           -- 'pending' | 'sent' | 'failed'
  storage_url     text                                                  -- GCS for PDF copies
);

-- ───────────────────────── Receipt number sequence ─────────────────────────

-- Use a per-outlet, per-day counter via a Postgres advisory lock + table to avoid sequence gaps surprising users.
CREATE TABLE receipt_counter (
  tenant_id  text NOT NULL,
  outlet_id  text NOT NULL,
  fiscal_day date NOT NULL,
  next_seq   int  NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, outlet_id, fiscal_day)
);
```

### 6.4 State Machines

#### 6.4.1 Transaction State

```
                         ┌──────────────┐
   create  ──────────▶  │     OPEN      │
                         └──────┬───────┘
                                │
                  add/remove items, modify
                                │
                        ┌───────▼────────┐
                        │   payment(s)   │
                        │   accumulate   │
                        └───────┬────────┘
                                │ paid_total >= grand_total
                                ▼
                         ┌──────────────┐
                         │     PAID      │ ──── close (auto/manual) ──▶ CLOSED
                         └──────┬───────┘
                                │
                                │ refund (any amount)
                                ▼
            ┌──────────────────────────────────────┐
            │  PARTIAL_REFUNDED  ─────▶  REFUNDED  │
            └──────────────────────────────────────┘
                                ▲
                                │ refund_total = grand_total
                                │
   void (with approval)  ───▶  VOIDED  (terminal; cannot transition out)
```

Invariants:
- **CLOSED is terminal** for forward progression. Once closed, the transaction is immutable except for refund. A "void after close" must be modelled as a refund + new return transaction, never as a void.
- **VOIDED is terminal**. A voided transaction never produced revenue and never produced inventory mutations (or, if it did, they were reversed atomically in the void).
- The transition `OPEN → VOIDED` reverses any KDS tickets fired (sends a "cancel" event to KDS). The transition `PAID → REFUNDED` does not cancel KDS — kitchen has already cooked.

#### 6.4.2 Order Session State

`open → closed | voided`. A session is `closed` when all its transactions are `paid`/`closed` or `voided`. The table is released (status `dirty`, then `available` after cleanup).

#### 6.4.3 Shift State

`open → closed`. A shift cannot close while it has any `open` transactions. The application enforces this with `SELECT FOR UPDATE` on `shift` row + check on `transaction WHERE status = 'open' AND shift_id = ?`.

#### 6.4.4 Table State

```
   AVAILABLE ───seat──▶ OCCUPIED ───all bills paid──▶ DIRTY ───clean──▶ AVAILABLE
       │                                                │
       └──reserve──▶ RESERVED ──seat──▶ OCCUPIED        │
                       │                                 │
                       └────cancel────▶ AVAILABLE        │
                                                         │
                              admin block ─▶ BLOCKED ◀───┘
```

### 6.5 Endpoint Catalog (POS)

Full list. All paths under `/v2`. All require auth + tenant claim. Permissions per §4.1.

| # | Method | Path | Permission | Idempotent? | Notes |
|---|---|---|---|---|---|
| **Shifts** ||||||
| 1 | POST | `/shifts` | `pos.shift.open` | yes (header) | Open a new shift; rejects if user has open shift in this outlet. |
| 2 | POST | `/shifts/{id}/close` | `pos.shift.close` | yes | Closes; computes variance; rejects if open transactions remain. |
| 3 | POST | `/shifts/{id}/cash-movements` | `pos.shift.cash` | yes | Paid-in / paid-out / drop. |
| 4 | GET | `/shifts/{id}` | `pos.shift.read` | n/a | Read shift incl. live metrics. |
| 5 | GET | `/shifts/{id}/x-report` | `pos.shift.read` | n/a | Mid-shift report (no close). |
| 6 | GET | `/shifts/{id}/z-report` | `pos.shift.read` | n/a | Closed-shift report. |
| **Tables** ||||||
| 7 | GET | `/outlets/{id}/tables` | `pos.table.read` | n/a | All tables with current status. |
| 8 | POST | `/tables/{id}/seat` | `pos.session.create` | yes | Create order_session for table. |
| 9 | POST | `/tables/{id}/release` | `pos.table.write` | yes | Mark dirty/available. |
| 10 | POST | `/tables/{id}/reserve` | `pos.table.write` | yes | Reserve. |
| 11 | POST | `/sessions/{id}/move` | `pos.session.write` | yes | Move session to another table. |
| 12 | POST | `/sessions/{id}/merge` | `pos.session.write` | yes | Merge with another session. |
| 13 | POST | `/sessions/{id}/split` | `pos.session.write` | yes | Split into N transactions. |
| **Transactions** ||||||
| 14 | POST | `/transactions` | `pos.transaction.create` | yes (REQUIRED) | Create open transaction. Body has the full intended state (items, modifiers, customer). |
| 15 | PATCH | `/transactions/{id}` | `pos.transaction.write` | yes | Modify items/discounts while OPEN. |
| 16 | POST | `/transactions/{id}/items` | `pos.transaction.write` | yes | Add line item. |
| 17 | DELETE | `/transactions/{id}/items/{itemId}` | `pos.transaction.write` | yes | Void line item (with approval). |
| 18 | POST | `/transactions/{id}/discounts` | `pos.transaction.write` | yes | Apply transaction-level discount. |
| 19 | POST | `/transactions/{id}/fire-kitchen` | `pos.transaction.write` | yes | Send to KDS (creates kds_tickets). |
| 20 | POST | `/transactions/{id}/payments` | `pos.transaction.pay` | yes (REQUIRED) | Record a payment leg (split-payment). |
| 21 | POST | `/transactions/{id}/payments/{pid}/confirm` | `pos.transaction.pay` | yes | Webhook-style confirmation for QRIS / e-wallet. |
| 22 | POST | `/transactions/{id}/close` | `pos.transaction.write` | yes | Manual close (auto-closes when paid_total ≥ grand_total). |
| 23 | POST | `/transactions/{id}/void` | `pos.transaction.void` | yes | Void entire transaction (supervisor PIN). |
| 24 | POST | `/transactions/{id}/refund` | `pos.transaction.refund` | yes | Refund full / partial / item-level. |
| 25 | GET | `/transactions/{id}` | `pos.transaction.read` | n/a | Read transaction. |
| 26 | GET | `/transactions` | `pos.transaction.read` | n/a | List with filters: outlet, shift, status, dateRange, customer, cashier. |
| 27 | POST | `/transactions/{id}/receipts` | `pos.receipt.send` | yes | Print/email/WA a receipt. |
| 28 | POST | `/transactions/{id}/duplicate-receipt` | `pos.receipt.send` | yes | Reprint. |
| **Hold orders** ||||||
| 29 | POST | `/hold-orders` | `pos.hold.create` | yes | Park current cart. |
| 30 | GET | `/hold-orders` | `pos.hold.read` | n/a | List active holds. |
| 31 | POST | `/hold-orders/{id}/resume` | `pos.hold.write` | yes | Resume into a transaction. |
| 32 | DELETE | `/hold-orders/{id}` | `pos.hold.write` | yes | Release without resume. |
| **KDS** ||||||
| 33 | GET | `/kds/stations/{id}/tickets` | `pos.kds.read` | n/a | Active tickets for station. |
| 34 | POST | `/kds/tickets/{id}/items/{itemId}/mark` | `pos.kds.write` | yes | Mark item ready/served. |
| 35 | POST | `/kds/tickets/{id}/bump` | `pos.kds.write` | yes | Bump ticket (all items ready). |
| 36 | POST | `/kds/tickets/{id}/recall` | `pos.kds.write` | yes | Un-bump. |
| 37 | WS | `/kds/stations/{id}/stream` | `pos.kds.read` | n/a | WebSocket subscription. |
| **Sync (offline)** ||||||
| 38 | POST | `/sync/operations` | inferred from op | yes (REQUIRED) | Batch upload of queued ops; returns per-op result. |
| 39 | GET | `/sync/snapshot` | per resource | n/a | Bootstrap snapshot for a fresh device. |
| 40 | GET | `/sync/changes?since=...` | per resource | n/a | Incremental updates for already-bootstrapped devices. |

### 6.6 Sample Request: Create Transaction

```http
POST /v2/transactions
Authorization: Bearer eyJ...
Idempotency-Key: 01J7Z6XY9K3W4V8H6JNTAB1234
X-Device-Id: 01J...kasir-tablet-3
Content-Type: application/json

{
  "outlet_id": "01J...outlet",
  "shift_id":  "01J...shift",
  "session_id": "01J...session",
  "order_type": "dine_in",
  "customer_id": null,
  "pax": 2,
  "items": [
    {
      "client_item_id": "01J...lineA",
      "product_id": "01J...kopiSusu",
      "variant_id": "01J...largeIced",
      "qty": "1.0000",
      "unit_price_override": null,
      "modifiers": [
        { "attribute_value_id": "01J...oatMilk" }
      ],
      "notes": "less ice",
      "discounts": [
        { "type": "percent", "value": "10.00", "reason": "member-gold" }
      ]
    }
  ],
  "transaction_discounts": [],
  "service_charge_pct": "5.00",
  "tax_inclusive": true,
  "device_clock": "2026-05-07T09:14:32+07:00",
  "originated_offline_at": null
}
```

Response (200 / 201):

```json
{
  "data": {
    "id": "01J...txn",
    "receipt_number": "20260507-MTG-00128",
    "status": "open",
    "subtotal":  "55000.0000",
    "discount_total": "5500.0000",
    "service_charge": "2475.0000",
    "tax_total":      "5147.5000",
    "rounding":       "-22.5000",
    "grand_total":    "57100.0000",
    "items": [ /* echoed with computed line totals */ ],
    "kds_tickets_pending": 1
  }
}
```

The same `Idempotency-Key` returns the same response. A different body with the same key returns 409.

### 6.7 The Commit Pipeline (in-process)

Inside `POST /transactions/{id}/close`:

```
BEGIN TRANSACTION;
  SET LOCAL app.tenant_id = :tid;

  -- 1. Lock transaction row (prevent concurrent close)
  SELECT * FROM transaction WHERE id = :id FOR UPDATE;

  -- 2. Validate state, money, payments
  ASSERT status = 'open';
  ASSERT paid_total >= grand_total;

  -- 3. Allocate inventory (snapshot of consumed batches per FEFO)
  --    Calls inventory module → INSERT INTO stock_movement (one per consumed batch)
  --    Updates inventory_balance per ingredient
  --    Computes hpp_unit per transaction_item; UPDATEs transaction_item.hpp_unit

  -- 4. Generate journal entry
  --    Calls finance module → INSERT INTO journal (header) + journal_line (legs)
  --    Sum of debits == sum of credits (enforced by CHECK constraint at journal level)

  -- 5. Update transaction
  UPDATE transaction SET status = 'paid', paid_at = now(), closed_at = now() WHERE id = :id;

  -- 6. Outbox events
  INSERT INTO event_outbox (...) VALUES
    ('pos.transaction.committed', ...),
    ('inventory.stock.consumed',  ...),
    ('finance.journal.posted',    ...);

COMMIT;
```

Because all writes are in one Postgres transaction, the system has these guarantees:
- A successful POS commit **always** has stock movements + journal entry. There is no scenario where the bill is paid but inventory or finance is missing.
- A failed commit (any step) rolls back everything. The cashier sees an error and can retry.
- The outbox publisher delivers to Pub/Sub at-least-once *after* commit, so AI workers, webhooks, and the dashboard converge eventually but never race the commit itself.

Performance: this transaction is the hot path. Target wall-clock: < 100 ms (DB) + 50 ms (app). It must fit the 500 ms p95 budget end-to-end. Indexes and statement count are tuned for this.

### 6.8 Offline-First Sync Protocol

The PWA on the cashier tablet treats the network as flaky-by-default. The local-first design (per PRD §18) is implemented as follows.

#### 6.8.1 Local Storage (IndexedDB)

Each tenant device has these object stores:

| Store | Purpose | Approx Size |
|---|---|---|
| `master.products` | All active products, variants, prices, modifiers | 2–10 MB |
| `master.customers` | Indexed by phone, name | 5–50 MB depending on tenant |
| `master.promos` | Active promos with rules | < 1 MB |
| `master.taxes_rounding_outlet` | Outlet config | < 1 KB |
| `state.shift` | Current shift cached | < 1 KB |
| `state.openTransactions` | Currently-open transactions on this device | varies |
| `outbox.operations` | Pending sync operations | varies |
| `meta.changeCursor` | Last successful sync timestamp per resource | < 1 KB |

#### 6.8.2 Operation Envelope

Every mutation done while offline is recorded as an operation in `outbox.operations`:

```ts
type Operation = {
  client_op_id: string;          // ULID, generated locally
  client_device_id: string;
  user_id: string;
  shift_id: string;
  occurred_at: string;           // ISO with TZ
  type:
    | 'transaction.create'
    | 'transaction.add_item'
    | 'transaction.void_item'
    | 'transaction.pay'
    | 'transaction.close'
    | 'transaction.void'
    | 'transaction.refund'
    | 'shift.open' | 'shift.close'
    | 'hold_order.create' | 'hold_order.resume'
    | 'kds.bump'
    | 'cash_drawer.movement';
  payload: Record<string, unknown>;
  attempt_count: number;
  last_error?: { code: string; message: string };
};
```

`client_op_id` is the idempotency key when this op is sent to the server.

#### 6.8.3 Sync Loop

```
loop every 5 seconds (or immediately on event):
  if !online: continue
  ops = outbox.operations.where(status = 'pending').orderBy(occurred_at).limit(50)
  if ops.empty: poll for inbound changes; continue
  POST /sync/operations { ops }
  for each result in response:
    if result.status == 'ok':
      apply server-canonical state to local stores
      mark op as synced, delete after 24h retention
    elif result.status == 'conflict':
      enter conflict resolution flow (UI prompt to supervisor)
    elif result.status == 'transient_error':
      backoff (exponential, capped 60s); leave op pending
    elif result.status == 'permanent_error':
      mark op as failed; show user a clear error; require manual action
```

#### 6.8.4 Server-side Sync Endpoint

```http
POST /v2/sync/operations
Authorization: Bearer ...
Content-Type: application/json
{ "ops": [ <Operation>, <Operation>, ... ] }
```

Server processes each op as if it were a normal API call, with two adjustments:
1. The op's `client_op_id` is used as the idempotency key — replays return the cached response.
2. `occurred_at` is honored for business-time-sensitive logic (which fiscal day the transaction belongs to), but the system clock is used for `created_at` audit fields. Skew between the two is logged; > 5 minute skew sets a flag on the transaction for review.

Response:

```json
{
  "results": [
    {
      "client_op_id": "01J...",
      "status": "ok",
      "server_state": { "transaction": { "id": "01J...", "status": "paid", ... } }
    },
    {
      "client_op_id": "01J...",
      "status": "conflict",
      "conflict": {
        "type": "stock_negative",
        "detail": "Beef batch BT-20260507-001 stock would go negative by -0.3 kg"
      }
    }
  ]
}
```

#### 6.8.5 Conflict Types & Resolutions

| Conflict | Cause | Default Resolution |
|---|---|---|
| `stock_negative` | Two devices sold the same batch's last units offline | Server applies in occurrence order; later device's items are flagged; supervisor reviews and either accepts (creates negative-stock alert) or partially voids the affected items. |
| `price_changed` | Master price changed between offline order and sync | Honor the price snapshot in the order. The order is "frozen" at the price the customer was quoted. |
| `promo_inactive` | Promo expired between order and sync | Honor the promo if `occurred_at` is within the original window; reject if outside. |
| `shift_closed` | Cashier's shift closed (e.g., supervisor force-closed) before offline op syncs | Op rejected; require new shift to be opened, op replayed under new shift_id. |
| `void_after_close` | Offline void on a transaction that was closed by another device | Auto-promote to a refund; require supervisor approval. |

All conflicts are **server-authoritative**. The client never silently overwrites. Anything ambiguous lands on the supervisor's review queue.

#### 6.8.6 Bootstrap & Incremental Snapshot

A fresh device hits `GET /sync/snapshot?outlet_id=...` which streams (chunked) the full master + active state needed for offline operation. ~2–10 MB typical, downloaded over 1–5 seconds on 3G.

Subsequent reconnects use `GET /sync/changes?since={cursor}&resources=products,promos,...` which returns delta. Cursor is per-resource (`updated_at` watermark, not a global LSN — simpler).

#### 6.8.7 Multi-Device Sync (LAN Mode)

Per PRD §18.6, multiple devices in one outlet must collaborate without internet. Implementation:

- One device elects itself "**hub**" via a deterministic election (lowest `device_id` among devices that opted in).
- Other devices discover the hub via mDNS (`_kasiros._tcp.local`).
- Devices push their outbox to the hub instead of (or in addition to) the cloud.
- The hub buffers and dedupes by `client_op_id`, then pushes upstream when internet returns.
- KDS displays subscribe to the hub's WebSocket. The hub also runs a local Pub/Sub-like fanout.

This adds substantial complexity — recommend deferring to Phase 2 if LAN-with-no-cloud isn't a hard launch requirement.

### 6.9 KDS WebSocket Protocol

```
wss://api.kasiros.com/v2/kds/stations/{station_id}/stream
```

Authentication: short-lived JWT in `Sec-WebSocket-Protocol` subprotocol header.

Server → client messages:

```json
// On connect: snapshot
{ "type": "snapshot", "tickets": [ /* active tickets */ ] }

// New ticket
{ "type": "ticket.fired", "ticket": { ... } }

// Item state change
{ "type": "ticket.item.updated", "ticket_id": "...", "item_id": "...", "status": "ready" }

// Bump
{ "type": "ticket.bumped", "ticket_id": "...", "bumped_at": "..." }

// Recall
{ "type": "ticket.recalled", "ticket_id": "..." }

// Cancel (transaction voided)
{ "type": "ticket.cancelled", "ticket_id": "...", "reason": "transaction_voided" }
```

Client → server (less common, also exposed as REST for retry):

```json
{ "type": "item.mark", "ticket_id": "...", "item_id": "...", "status": "ready" }
{ "type": "ticket.bump", "ticket_id": "..." }
```

Heartbeat: server pings every 20s; client must pong within 10s or connection is closed and reopened.

Backpressure: each station's stream is a separate channel; slow clients don't affect other stations.

### 6.10 Receipt Numbering

Receipt numbers are user-facing and must be:
- Unique per outlet
- Sequential and gap-free (auditors hate gaps; every gap raises questions)
- Resilient to offline operation

Algorithm:
- Online: server assigns from `receipt_counter` table inside the commit transaction (advisory lock per outlet/day).
- Offline: device pre-allocates a block of 100 numbers from the server when it has connectivity (`POST /outlets/{id}/receipt-numbers/reserve?count=100`). Numbers are tagged with the device. When the device syncs, used numbers are reported. Unused numbers in a block expire and are returned to the pool at end of fiscal day (a cleanup job re-issues them — or, more conservatively, marks them "void: device did not use" for audit clarity).
- Format: `{YYYYMMDD}-{outlet.code-short}-{seq:05d}` e.g. `20260507-MTG-00128`.

This is the only system-wide gap-free sequence; everything else uses ULIDs.

### 6.11 Edge Cases & Failure Modes

| Scenario | Behavior |
|---|---|
| Cashier closes browser mid-transaction | Transaction stays `open`. Next login sees it in "in-progress" list. After 24h, supervisor receives daily report of stale opens. |
| Power cut during commit | Postgres transaction never committed → atomic rollback. POS UI re-attempts via idempotency key on next online. |
| QRIS payment confirmed by gateway but webhook lost | Reconciliation job fetches gateway statement nightly, matches by `reference`, marks `payment.status = 'settled'` if found. Variance investigated. |
| Customer disputes a transaction 30 days later | Audit log + immutable transaction record + payment.raw_response provides full forensic trail. |
| Two cashiers on same tablet | Cashier identification is per-action (PIN), not per-device. Each action records `user_id` from the active session. |
| Tablet died with un-synced transactions | Transactions remain in IndexedDB on the broken device. Recovery: the device must be brought back online. If hardware-dead, the data is lost — this is why hub-mode and aggressive sync are recommended. |
| Receipt printer offline | Transaction commits regardless. `receipt.delivery_status = 'pending'`. Background retry attempts up to 5 times. UI shows pending indicator. |
| KDS station offline | Tickets accumulate in `kds_ticket WHERE status='new'`. When the station reconnects, snapshot delivers the backlog. Items already cooked manually are bumped catch-up by supervisor. |
| Negative-stock sale (offline-induced) | Sale committed but `stock_movement` produces negative balance; alert fires; supervisor must reconcile before next opname. |
| Refund of a partial-paid transaction (DP for catering) | Modeled as `partial_refund`; original payments are refunded proportionally unless an explicit target payment is set in the refund body. |
| Same idempotency key, different body | 409 `idempotency_key_conflict`; UI surfaces error with details. |
| Clock skew (device clock 30 min ahead/behind) | Server uses `now()` for audit. Op's `occurred_at` retained for business-day classification; if skew > 5 min, transaction flagged. |

### 6.12 Performance Notes

- All POS reads use the primary index `(tenant_id, outlet_id, ...)`. The query planner is verified per release with `EXPLAIN ANALYZE` regression tests.
- The transaction commit pipeline has been counted: 1 SELECT (lock), 1 SELECT (allocation calc), 3–6 INSERTs (depends on items), 1 UPDATE, 1–3 INSERTs into outbox. ≤ 12 statements, all on indexed paths.
- Ingredient allocation under FEFO requires a per-batch SELECT — see §8 for the algorithm. For high-cardinality SKUs, this is the second hottest query in the system.
- Receipt rendering (PDF) is deferred to `pdf-worker`. The synchronous response only returns the receipt number; the PDF arrives via webhook or polling.

---

## 7. Engine 3 — Master Barang Enterprise (Drill-Down)

The product catalog is the second most read-from data set in the system (after live transactions). Every POS request reads it; every sync snapshot dumps it; every kitchen ticket renders from it. It must be **fast to read, expressive in modeling, and bulletproof under bulk import**.

The PRD specifies:
- 4-level hierarchy (Department → Category → Sub-Category → SKU) plus optional 5th level (Variant).
- Up to 5 attribute groups per product, with combinatorial variants.
- 5 media files per product (image or video), with auto-thumbnail pipeline.
- Bulk import up to 5,000 SKUs per file with three modes (NEW / UPSERT / REPLACE).
- Multi-outlet pricing, multi-tier pricing, scheduled availability.

### 7.1 Domain Model & Trade-offs

The combinatorial-variant model is the modeling crux. Two viable approaches:

**Approach A — Pre-materialized variants ("variant SKU as a row").** Each combination of attribute values gets its own row in a `product_variant` table with its own SKU, price, stock-tracking flag. Pros: simple queries, simple stock tracking, simple POS. Cons: 5 attribute groups × 4 values each = 1,024 variant rows per product. Bulk operations (price update across all sizes) require touching every row.

**Approach B — Attributes as a graph.** Product has attribute_groups; each group has values; the variant is computed at runtime from selected values. Pros: compact storage. Cons: complex queries, hard to track stock per variant, hard to override price per variant.

**Decision: Approach A, with a guardrail.** Pre-materialize variant rows because the POS hot path can't afford runtime computation, and stock-tracking-per-variant is in scope. The guardrail: a hard limit of **256 variants per product** (logged + alerted at 200). 256 covers any realistic restaurant case (5 sizes × 4 temps × 4 sweetness × 3 milk types = 240). Tenants needing more get a UX nudge to split into separate products.

For mass operations (e.g., "raise all Large variant prices by 5%"), a `variant_template` system lets users target by attribute value rather than by SKU.

### 7.2 ERD

```
       department
            │
            ▼
       category
            │
            ▼
       subcategory
            │
            ▼
        product ─────────┬─────────┐
            │            │         │
            ▼            ▼         ▼
   product_outlet   product_   product_
   _availability    media     attribute
                              _group
                                  │
                                  ▼
                          attribute_value
                                  │
                                  │
                                  ▼
                          product_variant ──── variant_attribute_value
                                  │
                                  ▼
                          variant_outlet_price
```

Plus: `product_recipe` (links to inventory's BOM, see §8), `product_tag`, `unit`, `tax_class`, `kitchen_station`, `printer`.

### 7.3 DDL — Master Schema

```sql
-- ───────────────────────── Hierarchy ─────────────────────────

CREATE TABLE department (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  deleted_at  timestamptz,
  UNIQUE (tenant_id, name) WHERE deleted_at IS NULL
);

CREATE TABLE category (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  department_id text NOT NULL REFERENCES department(id),
  name          text NOT NULL,
  sort_order    int  NOT NULL DEFAULT 0,
  is_active     boolean NOT NULL DEFAULT true,
  deleted_at    timestamptz,
  UNIQUE (tenant_id, department_id, name) WHERE deleted_at IS NULL
);

CREATE TABLE subcategory (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  category_id text NOT NULL REFERENCES category(id),
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  deleted_at  timestamptz,
  UNIQUE (tenant_id, category_id, name) WHERE deleted_at IS NULL
);

-- ───────────────────────── Units ─────────────────────────

CREATE TABLE unit (
  id          text PRIMARY KEY,
  tenant_id   text,                                                -- NULL means system-wide preset
  code        text NOT NULL,                                        -- 'pcs', 'porsi', 'gelas', 'kg', 'g', 'ml', 'l'
  name        text NOT NULL,
  base_unit   text,                                                 -- e.g. 'g' for unit 'kg'
  base_factor numeric(18,6),                                        -- 1 kg = 1000 g
  is_system   boolean NOT NULL DEFAULT false
);

-- ───────────────────────── Tax classes ─────────────────────────

CREATE TABLE tax_class (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL,
  name         text NOT NULL,                                       -- 'Standard 11%', 'Zero-rated', 'Exempt'
  rate         numeric(5,2) NOT NULL,
  is_inclusive boolean NOT NULL DEFAULT true,
  is_default   boolean NOT NULL DEFAULT false
);

-- ───────────────────────── Product (parent SKU) ─────────────────────────

CREATE TABLE product (
  id                 text PRIMARY KEY,
  tenant_id          text NOT NULL,
  sku                text NOT NULL,                                  -- auto P-XXXX or manual
  barcode            text,
  plu_code           text,
  name               text NOT NULL,
  name_alias         text,
  name_en            text,
  short_description  text,
  description        text,
  department_id      text NOT NULL REFERENCES department(id),
  category_id        text NOT NULL REFERENCES category(id),
  subcategory_id     text REFERENCES subcategory(id),
  tax_class_id       text REFERENCES tax_class(id),
  default_unit_id    text NOT NULL REFERENCES unit(id),              -- selling unit
  production_unit_id text REFERENCES unit(id),                       -- recipe unit
  conversion_factor  numeric(18,6) NOT NULL DEFAULT 1,
  preparation_time_min int,
  kitchen_station_id text,
  printer_id         text,
  base_price         numeric(18,4) NOT NULL,
  hpp_manual         numeric(18,4),                                  -- optional override
  hpp_auto           numeric(18,4),                                  -- computed from recipe (read-only here, written by inventory)
  member_price       numeric(18,4),
  serving_size       text,
  calorie_count      int,
  allergens          text[]      DEFAULT '{}',
  spice_level        smallint,                                        -- 0..5
  is_halal           boolean,
  is_vegetarian      boolean,
  is_vegan           boolean,
  is_gluten_free     boolean,
  is_pre_order_only  boolean NOT NULL DEFAULT false,
  pre_order_min_hours int,
  min_order_qty      numeric(12,4),
  max_order_qty      numeric(12,4),
  status             text NOT NULL DEFAULT 'active',                 -- active | inactive | draft | discontinued | seasonal
  out_of_stock_behavior text NOT NULL DEFAULT 'show_unavailable',    -- 'hide' | 'show_unavailable' | 'allow_pre_order'
  display_color      text,                                            -- hex
  emoji              text,
  sort_order         int NOT NULL DEFAULT 0,
  slug               text,                                             -- for digital menu URL
  seo_title          text,
  meta_description   text,
  is_featured        boolean NOT NULL DEFAULT false,
  available_schedule jsonb,                                            -- { "mon": [{from:"11:00",to:"14:00"}], ... }
  tags               text[] DEFAULT '{}',
  internal_notes     text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  search_vector      tsvector,                                        -- for full-text search (name, alias, sku, barcode, tags)
  UNIQUE (tenant_id, sku) WHERE deleted_at IS NULL
);

CREATE INDEX product_tenant_active ON product(tenant_id, status) WHERE deleted_at IS NULL;
CREATE INDEX product_dept ON product(tenant_id, department_id) WHERE deleted_at IS NULL;
CREATE INDEX product_cat ON product(tenant_id, category_id) WHERE deleted_at IS NULL;
CREATE INDEX product_barcode ON product(tenant_id, barcode) WHERE barcode IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX product_search ON product USING GIN (search_vector);

-- Trigger to maintain tsvector on insert/update.
CREATE FUNCTION product_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('simple', coalesce(NEW.name,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.name_alias,'')), 'B') ||
    setweight(to_tsvector('simple', coalesce(NEW.sku,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.barcode,'')), 'A') ||
    setweight(to_tsvector('simple', array_to_string(coalesce(NEW.tags, '{}'), ' ')), 'C');
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER product_search_update BEFORE INSERT OR UPDATE ON product
  FOR EACH ROW EXECUTE FUNCTION product_search_trigger();

-- ───────────────────────── Per-outlet availability & price override ─────────────────────────

CREATE TABLE product_outlet_availability (
  product_id  text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  outlet_id   text NOT NULL,
  tenant_id   text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  is_soldout  boolean NOT NULL DEFAULT false,
  price_override numeric(18,4),
  PRIMARY KEY (product_id, outlet_id)
);

-- ───────────────────────── Attribute groups & values (for variants) ─────────────────────────

CREATE TABLE product_attribute_group (
  id              text PRIMARY KEY,
  product_id      text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  name            text NOT NULL,                                     -- 'Size', 'Temperature', 'Topping'
  is_required     boolean NOT NULL DEFAULT true,
  is_multi_select boolean NOT NULL DEFAULT false,
  min_selection   int NOT NULL DEFAULT 0,
  max_selection   int,
  default_value_id text,                                               -- FK soft to product_attribute_value
  sort_order      int NOT NULL DEFAULT 0
);

CREATE TABLE product_attribute_value (
  id              text PRIMARY KEY,
  group_id        text NOT NULL REFERENCES product_attribute_group(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  name            text NOT NULL,                                     -- 'Large', 'Iced', 'Oat Milk'
  price_modifier  numeric(18,4) NOT NULL DEFAULT 0,                  -- + or - on base price
  is_default      boolean NOT NULL DEFAULT false,
  sort_order      int NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true
);

-- ───────────────────────── Pre-materialized variants ─────────────────────────

CREATE TABLE product_variant (
  id            text PRIMARY KEY,
  product_id    text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  tenant_id     text NOT NULL,
  sku           text NOT NULL,                                       -- auto: SKU-PARENT-V001
  barcode       text,
  name          text NOT NULL,                                       -- 'Large - Iced - Oat Milk'
  price_override numeric(18,4),                                        -- absolute override (or NULL = base + sum modifiers)
  hpp_override  numeric(18,4),
  weight_g      numeric(12,2),
  stock_track   boolean NOT NULL DEFAULT false,                       -- if true, stock is tracked per variant
  status        text NOT NULL DEFAULT 'active',
  sort_order    int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, sku)
);

CREATE INDEX variant_product ON product_variant(product_id);

CREATE TABLE variant_attribute_value (
  variant_id text NOT NULL REFERENCES product_variant(id) ON DELETE CASCADE,
  value_id   text NOT NULL REFERENCES product_attribute_value(id),
  tenant_id  text NOT NULL,
  PRIMARY KEY (variant_id, value_id)
);

-- The combinatorial uniqueness invariant: a product cannot have two variants with the same set of attribute values.
-- Enforced via deterministic hash column:
ALTER TABLE product_variant ADD COLUMN attr_signature text;
-- Application computes attr_signature = sha256(sorted(value_ids).join('|')); UNIQUE constraint on (product_id, attr_signature).
CREATE UNIQUE INDEX variant_unique_combo ON product_variant(product_id, attr_signature) WHERE attr_signature IS NOT NULL;

-- Per-outlet variant pricing (rare but supported)
CREATE TABLE variant_outlet_price (
  variant_id text NOT NULL REFERENCES product_variant(id) ON DELETE CASCADE,
  outlet_id  text NOT NULL,
  tenant_id  text NOT NULL,
  price      numeric(18,4) NOT NULL,
  PRIMARY KEY (variant_id, outlet_id)
);

-- ───────────────────────── Tier pricing ─────────────────────────

CREATE TABLE product_tier_price (
  id          text PRIMARY KEY,
  product_id  text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  variant_id  text REFERENCES product_variant(id) ON DELETE CASCADE,
  tenant_id   text NOT NULL,
  tier_code   text NOT NULL,                                        -- 'bronze' | 'silver' | ... or custom
  price       numeric(18,4) NOT NULL
);

-- ───────────────────────── Happy hour / scheduled prices ─────────────────────────

CREATE TABLE product_scheduled_price (
  id          text PRIMARY KEY,
  product_id  text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  variant_id  text REFERENCES product_variant(id) ON DELETE CASCADE,
  tenant_id   text NOT NULL,
  price       numeric(18,4) NOT NULL,
  start_at    timestamptz,
  end_at      timestamptz,
  weekly_schedule jsonb,                                              -- recurring: {"mon":[{from,to}],...}
  outlets     text[],                                                  -- target outlets, NULL = all
  is_active   boolean NOT NULL DEFAULT true
);

-- ───────────────────────── Wholesale (qty-tier) pricing ─────────────────────────

CREATE TABLE product_wholesale_price (
  id          text PRIMARY KEY,
  product_id  text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  variant_id  text REFERENCES product_variant(id) ON DELETE CASCADE,
  tenant_id   text NOT NULL,
  min_qty     numeric(12,4) NOT NULL,
  price       numeric(18,4) NOT NULL
);

-- ───────────────────────── Media ─────────────────────────

CREATE TABLE product_media (
  id           text PRIMARY KEY,
  product_id   text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  variant_id   text REFERENCES product_variant(id) ON DELETE CASCADE,
  tenant_id    text NOT NULL,
  kind         text NOT NULL,                                       -- 'image' | 'video'
  storage_url  text NOT NULL,                                       -- gs://kasiros-media-{tenant}/...
  cdn_url      text NOT NULL,                                       -- https://cdn...
  thumb_80     text,
  thumb_400    text,
  thumb_800    text,
  alt_text     text NOT NULL,                                       -- enforced for accessibility
  bytes        bigint,
  width_px     int,
  height_px    int,
  duration_s   numeric(6,2),                                         -- video only
  sort_order   int NOT NULL DEFAULT 0,                               -- 0 = primary
  status       text NOT NULL DEFAULT 'processing',                  -- 'processing' | 'ready' | 'failed' | 'quarantined'
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  uploaded_by  text NOT NULL
);

CREATE INDEX media_product_sort ON product_media(product_id, sort_order) WHERE status = 'ready';
-- Enforce 5-media cap at app level (cheaper than CHECK with subquery).

-- ───────────────────────── Tags (for global tagging beyond text[]) ─────────────────────────

CREATE TABLE product_tag (
  id        text PRIMARY KEY,
  tenant_id text NOT NULL,
  name      text NOT NULL,                                          -- 'bestseller', 'new', 'spicy'
  color     text,
  UNIQUE (tenant_id, name)
);

CREATE TABLE product_tag_link (
  product_id text NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  tag_id     text NOT NULL REFERENCES product_tag(id) ON DELETE CASCADE,
  tenant_id  text NOT NULL,
  PRIMARY KEY (product_id, tag_id)
);
```

### 7.4 Endpoint Catalog (Master)

| # | Method | Path | Permission | Notes |
|---|---|---|---|---|
| **Hierarchy** ||||
| 1 | GET / POST / PATCH / DELETE | `/v2/departments` | `master.dept.*` | Standard CRUD. |
| 2 | Same | `/v2/categories` | `master.cat.*` | |
| 3 | Same | `/v2/subcategories` | `master.subcat.*` | |
| **Products** ||||
| 4 | GET | `/v2/products` | `master.product.read` | Filters: `q` (FTS), `department_id`, `category_id`, `status`, `outlet_id`, `tag`, `is_featured`, `cursor`, `limit`. |
| 5 | POST | `/v2/products` | `master.product.write` | Create product (no variants yet). |
| 6 | GET | `/v2/products/{id}` | `master.product.read` | Full doc with variants, media, prices, recipe summary. |
| 7 | PATCH | `/v2/products/{id}` | `master.product.write` | Partial update. |
| 8 | DELETE | `/v2/products/{id}` | `master.product.write` | Soft delete; refuses if referenced by open transactions. |
| 9 | POST | `/v2/products/{id}/duplicate` | `master.product.write` | Create copy with all attributes/variants/media (media as references, copy-on-edit). |
| **Variants** ||||
| 10 | GET | `/v2/products/{id}/variants` | `master.product.read` | List. |
| 11 | POST | `/v2/products/{id}/variants/generate` | `master.product.write` | Given attribute groups + values, generate cartesian product of variants (with limit 256). |
| 12 | POST | `/v2/products/{id}/variants` | `master.product.write` | Add a single variant manually. |
| 13 | PATCH | `/v2/variants/{id}` | `master.product.write` | Update variant. |
| 14 | DELETE | `/v2/variants/{id}` | `master.product.write` | Soft delete. |
| 15 | POST | `/v2/products/{id}/variants/bulk-price` | `master.product.write` | Mass update prices by attribute filter. |
| **Attributes** ||||
| 16 | POST | `/v2/products/{id}/attribute-groups` | `master.product.write` | |
| 17 | PATCH/DELETE | `/v2/attribute-groups/{id}` | `master.product.write` | |
| 18 | POST | `/v2/attribute-groups/{id}/values` | `master.product.write` | |
| 19 | PATCH/DELETE | `/v2/attribute-values/{id}` | `master.product.write` | Refuses if value is referenced by an active variant; soft-delete only. |
| **Outlet availability & pricing** ||||
| 20 | PUT | `/v2/products/{id}/availability/{outletId}` | `master.product.write` | Set `is_active`, `is_soldout`, `price_override`. |
| 21 | POST | `/v2/products/{id}/sold-out` | `pos.product.soldout` | Quick endpoint for KASIR/SUPERVISOR to flag sold-out (separate from full edit perms). |
| 22 | POST | `/v2/products/{id}/scheduled-prices` | `master.product.write` | Create happy-hour / time-bound price. |
| 23 | POST | `/v2/products/{id}/tier-prices` | `master.product.write` | Member tier price. |
| **Media** ||||
| 24 | POST | `/v2/products/{id}/media:initiate` | `master.product.write` | Returns a signed PUT URL to GCS + a media record id with status `processing`. |
| 25 | POST | `/v2/media/{id}:complete` | `master.product.write` | Client calls after upload completes; triggers async processing pipeline. |
| 26 | PATCH | `/v2/media/{id}` | `master.product.write` | Update alt text, sort order. |
| 27 | DELETE | `/v2/media/{id}` | `master.product.write` | Soft delete; lifecycle policy on GCS removes file in 30 days. |
| 28 | POST | `/v2/products/{id}/media:reorder` | `master.product.write` | Bulk reorder. |
| **Bulk operations** ||||
| 29 | POST | `/v2/products:import` | `master.product.import` | Returns `import_job_id`. Async. |
| 30 | GET | `/v2/import-jobs/{id}` | `master.product.import` | Status, progress, error report URL. |
| 31 | POST | `/v2/products:export` | `master.product.export` | Async; returns `export_job_id`; final URL signed. |
| 32 | GET | `/v2/products:template` | `master.product.read` | Download empty template (XLSX or CSV). |
| 33 | GET | `/v2/products:price-list` | `master.product.read` | Filtered XLSX. |
| 34 | GET | `/v2/products:digital-menu.pdf` | `master.product.read` | Branded menu PDF (renders in pdf-worker). |
| 35 | GET | `/v2/products:barcode-sheet.pdf` | `master.product.read` | Barcodes A4 grid. |

### 7.5 Variant Generation (server algorithm)

```
input:  product_id, [{group_id, value_ids[]}, ...]
        plus per-combo overrides (optional)
output: created variants, errors (e.g., over-limit)

1. Cartesian product of value_ids across groups.
2. If |result| > 256: reject with VARIANT_LIMIT_EXCEEDED, hint to split product.
3. For each combination:
   a. attr_signature = sha256(sorted(value_ids).join('|'))
   b. UPSERT variant by (product_id, attr_signature)
        - SKU = compute next available SKU-PARENT-Vnnn
        - name = join attribute value names with " - "
        - price_override = NULL (use base + modifiers)
   c. INSERT variant_attribute_value rows
4. Return list of (created, updated, skipped).
```

### 7.6 Pricing Resolution Algorithm

When POS asks "what's the price of this variant for this customer at this outlet right now?", the resolution order is:

```
1. variant_outlet_price (most specific)
2. product_outlet_availability.price_override
3. product_scheduled_price (active for current time + outlet match)
4. product_tier_price (matched to customer tier)
5. product_wholesale_price (matched to qty)
6. variant.price_override
7. product.base_price + sum(attribute_value.price_modifier for selected values)
```

This is computed in the server when the POS requests `GET /products/{id}/price?outlet_id=...&customer_id=...&qty=...&attribute_values=[...]`. For the offline POS, the algorithm is replicated client-side from the same data, using the snapshot. Outputs are deterministic and cacheable per-input — invalidation triggers on any of the source tables changing (Pub/Sub event → device sync → cache update).

### 7.7 Media Pipeline

Upload flow:

```
client                api               GCS                ai-worker (image-pipeline)
  │                    │                  │                       │
  │── initiate ───────▶│                  │                       │
  │                    │── signed URL ───▶│                       │
  │◀── upload URL +    │                  │                       │
  │     media_id       │                  │                       │
  │── PUT direct ─────────────────────────▶                       │
  │── complete ───────▶│                  │                       │
  │                    │── publish event ─────────────────────────▶│
  │                    │                  │  fetch original ──────│
  │                    │                  │  scan virus           │
  │                    │                  │  generate webp 80,400,800
  │                    │                  │  if video: ffmpeg     │
  │                    │                  │    transcode + thumb  │
  │                    │                  │  validate dimensions  │
  │                    │                  │  put back to GCS      │
  │                    │                  │  publish ready event  │
  │                    │◀─── update record ┐                      │
  │   (poll or WS notify)                  │                      │
```

Validation rules (PRD §5.5.1):
- Image: JPG/JPEG/PNG/WebP, ≤ 10 MB, ≥ 800×600.
- Video: MP4/MOV/WebM, ≤ 100 MB, ≤ 60 s.
- Virus scan failure → status `quarantined`, alert ADMIN.
- Dimension/duration violation → status `failed`, error visible to user.
- Strip EXIF/metadata, convert to WebP at 85% quality.
- Output: 80×80, 400×300, 800×600 thumbs. Original retained.

The 5-media-cap is enforced on `PATCH .../media/...:complete`: if active media count > 5 after this completes, reject and ask user to delete one first.

### 7.8 Bulk Import Pipeline

This is one of the most failure-prone features. The PRD specifies XLSX/CSV/JSON, ≤ 5,000 rows, three modes (NEW / UPSERT / REPLACE), with preview + error report. Here's the implementation:

```
1. POST /products:import with multipart upload + meta { mode, dry_run? }
   - api stores file to GCS, creates import_job row, publishes event.
   - Returns 202 with import_job_id.

2. import-worker (Cloud Run Job) picks up event:
   a. STREAM-PARSE the file (xlsx via streaming reader; CSV via line-by-line).
      Never load 5,000 × 200 columns into memory.
   b. Phase 1 — VALIDATE ALL ROWS, write findings to import_finding table:
      - SKU duplicates within file
      - SKU collisions with DB (per mode)
      - Missing required fields
      - Foreign-key existence: department, category, subcategory, unit, tax_class, kitchen_station
      - Numeric format (price, conversion_factor)
      - Enum validity (status, spice_level, allergens)
      - Variant rows referenced from another sheet
   c. If dry_run: stop here; return preview with errors.
   d. Phase 2 — APPLY in batches of 200 rows per Postgres transaction:
      - Per-batch transaction; if a row fails, mark as failed in import_finding, continue
      - On REPLACE mode: a savepoint + delete-and-recreate is gated to one product at a time
      - Updates outbox events for each created/updated product
   e. Phase 3 — REPORT:
      - Generate error report XLSX with original rows + error column
      - Save to GCS, signed URL in import_job.error_report_url
      - Update import_job.status = 'completed' or 'failed_partial'
      - Publish completion event; user gets WS notification + WhatsApp/email if subscribed
```

`import_job` and `import_finding` tables:

```sql
CREATE TABLE import_job (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  resource        text NOT NULL,                             -- 'product' (used for other importers later)
  mode            text NOT NULL,                             -- 'new' | 'upsert' | 'replace'
  source_url      text NOT NULL,                             -- gs:// path of uploaded file
  status          text NOT NULL DEFAULT 'queued',           -- queued | running | completed | failed | failed_partial
  started_at      timestamptz,
  finished_at     timestamptz,
  total_rows      int,
  succeeded       int,
  failed          int,
  error_report_url text,
  triggered_by    text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE import_finding (
  id            text PRIMARY KEY,
  job_id        text NOT NULL REFERENCES import_job(id) ON DELETE CASCADE,
  tenant_id     text NOT NULL,
  row_number    int NOT NULL,
  severity      text NOT NULL,                              -- 'error' | 'warning' | 'info'
  field         text,
  code          text NOT NULL,                              -- 'sku_duplicate' | 'invalid_category' | ...
  message       text NOT NULL,
  raw_row       jsonb
);

CREATE INDEX import_finding_job_severity ON import_finding(job_id, severity);
```

### 7.9 Export

Export is also async (could be huge). Filtering is identical to list endpoint. Output stored in GCS with a signed URL valid for 24 hours, retained for 7 days, then GCS lifecycle deletes.

PDF exports (digital menu, barcode sheet) go to pdf-worker which uses Puppeteer + Chromium to render server-side.

### 7.10 Edge Cases

| Scenario | Behavior |
|---|---|
| User changes the `default_unit_id` on a product with active recipes | Refuses; user must update recipes first. |
| User deletes an attribute value referenced by an active variant | Refuses; soft-delete the variant first. |
| Two cashiers update sold-out state concurrently | Last-write-wins; no real conflict — these are coarse flags. |
| Bulk import REPLACE on a product with open transactions referencing it | Allowed; existing transactions snapshot the product at sale-time, so they're unaffected. |
| Product price updated while customer holds an order with that item | Price-at-time is captured in `transaction_item.unit_price`; no retroactive change. |
| Variant generation requested for a product with > 256 combinations | Refused with `VARIANT_LIMIT_EXCEEDED`; UI suggests splitting product. |
| Image upload that fails AV scan | Quarantined; ADMIN gets notification. Visible in media list with red status; cannot be made primary. |
| User attempts 6th media upload | API rejects with `MEDIA_LIMIT_EXCEEDED`. |
| FTS search with Indonesian-specific accents (none) — but SKUs with dashes | Use `simple` config (no stemming), index on lowercase. |
| Schedule timezone | `available_schedule` and `product_scheduled_price` interpret times in outlet's timezone, not UTC. |

---

## 8. Engine 2 — Inventory Intelligence (Drill-Down)

This is where physical reality meets the database. Every gram of beef, every milliliter of milk, every batch of bread that enters or leaves the kitchen must produce a recorded mutation. The model has three layers:

1. **Ingredient master** — what raw materials exist, their units, their storage requirements.
2. **Mutation ledger** — every stock-changing event, append-only.
3. **Derived balances** — current stock per (ingredient, warehouse, batch), updated atomically with each mutation.

The PRD demands batch tracking with FEFO, recipe-driven auto-deduction at POS commit, multi-warehouse, opname workflow with variance approval, and a mutation log immutable enough to satisfy fraud forensics.

### 8.1 Modeling Decision: Ledger + Materialized Balance

The ledger is the source of truth. The balance table is a materialized view, written atomically with the mutation. Why not just `SUM(qty)` from the ledger on demand? At 100k mutations/month per outlet, a sum query becomes seconds. The hot path (POS commit checking stock, "is there enough beef?") needs O(1) access. The trade-off: every ledger write must update the balance. We accept this — it's two indexed UPSERTs, both in the same transaction.

If the balance table ever drifts from the ledger (bug, power cut between writes), a daily reconciliation job rebuilds the balance from the ledger as ground truth.

### 8.2 ERD

```
   ingredient ──── ingredient_supplier (M:N)
       │
       ├──▶ ingredient_warehouse_balance  (current stock per warehouse)
       │
       ├──▶ batch (unique, per goods receipt)
       │       │
       │       └──▶ batch_balance (qty remaining per warehouse per batch)
       │
       └──▶ stock_movement  (every IN/OUT/ADJUSTMENT, append-only)
                  │
                  ├──▶ stock_movement_batch_alloc  (which batches were affected)
                  │
                  └─▶ references: PO/GRN/transaction/opname/transfer/waste

   warehouse ◀── outlet
   recipe ──── recipe_ingredient (BOM)
                  │
                  └──▶ ingredient
```

### 8.3 DDL — Inventory Schema

```sql
-- ───────────────────────── Warehouses ─────────────────────────

CREATE TABLE warehouse (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  outlet_id       text NOT NULL,
  code            text NOT NULL,
  name            text NOT NULL,
  storage_type    text NOT NULL,                                     -- 'ambient' | 'chiller' | 'freezer' | 'dry' | 'chemical'
  min_temp_c      numeric(5,1),
  max_temp_c      numeric(5,1),
  capacity_l      numeric(12,2),
  pic_user_id     text,
  is_active       boolean NOT NULL DEFAULT true,
  iot_sensor_id   text,                                              -- optional
  UNIQUE (tenant_id, outlet_id, code)
);

-- ───────────────────────── Ingredient master ─────────────────────────

CREATE TABLE ingredient_category (
  id        text PRIMARY KEY,
  tenant_id text NOT NULL,
  parent_id text REFERENCES ingredient_category(id),
  name      text NOT NULL,
  UNIQUE (tenant_id, parent_id, name)
);

CREATE TABLE ingredient (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL,
  sku                 text NOT NULL,
  name                text NOT NULL,
  name_alias          text,
  category_id         text REFERENCES ingredient_category(id),
  stock_unit_id       text NOT NULL REFERENCES unit(id),             -- e.g. 'g'
  purchase_unit_id    text REFERENCES unit(id),                      -- e.g. 'karung 25kg'
  conversion_factor   numeric(18,6) NOT NULL DEFAULT 1,               -- 1 purchase unit = ? stock units
  primary_supplier_id text,                                            -- FK to procurement.supplier
  alt_supplier_ids    text[] DEFAULT '{}',
  is_halal_certified  boolean,
  bpom_number         text,
  barcode             text,
  shelf_life_days     int,
  storage_condition   text,                                          -- 'ambient' | 'chiller' | 'freezer' | 'dry'
  default_warehouse_id text REFERENCES warehouse(id),
  fefo_enabled        boolean NOT NULL DEFAULT true,
  min_stock           numeric(18,4) NOT NULL DEFAULT 0,
  max_stock           numeric(18,4),
  reorder_point       numeric(18,4),
  reorder_qty         numeric(18,4),
  lead_time_days      int,
  safety_stock        numeric(18,4) NOT NULL DEFAULT 0,
  avg_daily_usage     numeric(18,4),                                 -- materialized by AI worker, refresh daily
  latest_buy_price    numeric(18,4),                                 -- snapshot of most recent GRN unit price
  weighted_avg_cost   numeric(18,4),                                 -- moving-average cost (preferred for COGS)
  tags                text[] DEFAULT '{}',
  status              text NOT NULL DEFAULT 'active',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  UNIQUE (tenant_id, sku) WHERE deleted_at IS NULL
);

CREATE INDEX ingredient_category_idx ON ingredient(tenant_id, category_id);

-- ───────────────────────── Batch (per Goods Receipt) ─────────────────────────

CREATE TABLE batch (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL,
  ingredient_id       text NOT NULL REFERENCES ingredient(id),
  batch_no            text NOT NULL,                                 -- 'BT-20260507-0001' auto
  supplier_lot_no     text,
  manufacturing_date  date,
  received_at         timestamptz NOT NULL,
  expiry_date         date,
  supplier_id         text,
  unit_cost           numeric(18,4) NOT NULL,                         -- per stock_unit
  warehouse_id        text NOT NULL REFERENCES warehouse(id),
  qty_received        numeric(18,4) NOT NULL,
  qty_remaining       numeric(18,4) NOT NULL,                         -- starts == qty_received, decrements via FEFO
  status              text NOT NULL DEFAULT 'active',                 -- 'active' | 'consumed' | 'expired' | 'disposed' | 'recalled'
  grn_id              text,                                            -- FK to procurement.goods_receipt
  notes               text,
  recall_reason       text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, ingredient_id, batch_no)
);

CREATE INDEX batch_fefo ON batch(tenant_id, ingredient_id, warehouse_id, expiry_date)
  WHERE status = 'active' AND qty_remaining > 0;

CREATE INDEX batch_expiring ON batch(tenant_id, expiry_date)
  WHERE status = 'active' AND qty_remaining > 0;

-- ───────────────────────── Mutation ledger ─────────────────────────

CREATE TABLE stock_movement (
  id                text         PRIMARY KEY,                       -- ULID
  tenant_id         text         NOT NULL,
  outlet_id         text         NOT NULL,
  warehouse_id      text         NOT NULL REFERENCES warehouse(id),
  ingredient_id     text         NOT NULL REFERENCES ingredient(id),
  movement_type     text         NOT NULL,                          -- enum below
  qty_change        numeric(18,4) NOT NULL,                          -- signed: + for IN, - for OUT
  unit_id           text         NOT NULL,                          -- always stock_unit; conversion done at entry
  unit_cost         numeric(18,4),                                   -- for IN: price; for OUT: weighted-avg cost at time
  total_cost        numeric(18,4),                                   -- qty_change * unit_cost (signed)
  reference_type    text         NOT NULL,                          -- 'goods_receipt' | 'transaction' | 'adjustment' | 'transfer' | 'waste' | 'opening' | 'production' | 'return'
  reference_id      text,                                            -- ULID of the source document
  performed_by      text         NOT NULL,
  approved_by       text,
  occurred_at       timestamptz  NOT NULL DEFAULT now(),
  notes             text,
  hash_prev         bytea,
  hash              bytea NOT NULL                                    -- chain for tamper detection
);
-- movement_type enum: 'in_grn' | 'in_manual' | 'in_production' | 'in_transfer' | 'in_return_customer'
--                    | 'out_sale' | 'out_manual' | 'out_production' | 'out_transfer' | 'out_waste' | 'out_return_supplier'
--                    | 'adj_plus' | 'adj_minus' | 'opening'

REVOKE UPDATE, DELETE ON stock_movement FROM kasiros_app;
ALTER TABLE stock_movement ENABLE ROW LEVEL SECURITY;

CREATE INDEX stock_movement_ingredient_time
  ON stock_movement(tenant_id, ingredient_id, occurred_at DESC);

CREATE INDEX stock_movement_reference
  ON stock_movement(reference_type, reference_id);

-- For each movement, which batches were affected (for FEFO + traceability)
CREATE TABLE stock_movement_batch_alloc (
  id            text PRIMARY KEY,
  movement_id   text NOT NULL REFERENCES stock_movement(id),
  batch_id      text NOT NULL REFERENCES batch(id),
  qty           numeric(18,4) NOT NULL,                              -- signed
  unit_cost     numeric(18,4) NOT NULL,
  tenant_id     text NOT NULL
);

CREATE INDEX smba_movement ON stock_movement_batch_alloc(movement_id);
CREATE INDEX smba_batch ON stock_movement_batch_alloc(batch_id);

-- ───────────────────────── Materialized balances ─────────────────────────

CREATE TABLE ingredient_warehouse_balance (
  tenant_id      text NOT NULL,
  ingredient_id  text NOT NULL REFERENCES ingredient(id),
  warehouse_id   text NOT NULL REFERENCES warehouse(id),
  qty_on_hand    numeric(18,4) NOT NULL DEFAULT 0,
  qty_reserved   numeric(18,4) NOT NULL DEFAULT 0,                  -- for un-fired KDS tickets if we choose to reserve
  qty_available  numeric(18,4) GENERATED ALWAYS AS (qty_on_hand - qty_reserved) STORED,
  last_movement_at timestamptz,
  PRIMARY KEY (ingredient_id, warehouse_id)
);

CREATE INDEX iwb_low_stock ON ingredient_warehouse_balance(tenant_id, ingredient_id)
  WHERE qty_on_hand < 0 OR qty_reserved > qty_on_hand;

-- Per-batch remaining is on `batch.qty_remaining`. Batch-balance-per-warehouse is implied since batch has a warehouse_id.
-- If a batch is split across warehouses (rare), model as separate batch rows linked by lot_no.

-- ───────────────────────── Recipe / BOM ─────────────────────────

CREATE TABLE recipe (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  product_id      text REFERENCES product(id),                       -- the saleable product (variant or parent)
  variant_id      text REFERENCES product_variant(id),
  intermediate_id text REFERENCES intermediate_product(id),          -- if this recipe produces a semi-finished good
  yield_qty       numeric(12,4) NOT NULL DEFAULT 1,                  -- 1 recipe execution makes 1 saleable unit (or N intermediates)
  yield_unit_id   text NOT NULL REFERENCES unit(id),
  status          text NOT NULL DEFAULT 'active',
  version         int  NOT NULL DEFAULT 1,                            -- bump on edit, prior versions retained for past sales
  effective_from  timestamptz NOT NULL DEFAULT now(),
  effective_to    timestamptz,
  notes           text,
  created_by      text NOT NULL,
  approved_by     text,
  CHECK ((product_id IS NOT NULL OR variant_id IS NOT NULL OR intermediate_id IS NOT NULL))
);

CREATE INDEX recipe_target ON recipe(tenant_id, product_id, variant_id) WHERE status = 'active' AND effective_to IS NULL;

CREATE TABLE recipe_ingredient (
  id                  text PRIMARY KEY,
  recipe_id           text NOT NULL REFERENCES recipe(id) ON DELETE CASCADE,
  tenant_id           text NOT NULL,
  ingredient_id       text REFERENCES ingredient(id),
  intermediate_id     text REFERENCES intermediate_product(id),       -- multi-level BOM: a recipe consumes a semi-finished
  qty                 numeric(18,4) NOT NULL,                          -- per yield_qty of recipe
  unit_id             text NOT NULL REFERENCES unit(id),
  waste_factor_pct    numeric(5,2) NOT NULL DEFAULT 0,                 -- 0..100
  is_optional         boolean NOT NULL DEFAULT false,
  alt_ingredient_id   text REFERENCES ingredient(id),
  station_id          text,
  notes               text,
  CHECK ((ingredient_id IS NOT NULL) <> (intermediate_id IS NOT NULL))
);

-- An "intermediate product" is a semi-finished good (e.g. cooked rice batch, sauce base).
CREATE TABLE intermediate_product (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  sku         text NOT NULL,
  name        text NOT NULL,
  unit_id     text NOT NULL REFERENCES unit(id),
  shelf_life_hours int,
  storage_condition text,
  status      text NOT NULL DEFAULT 'active',
  UNIQUE (tenant_id, sku) WHERE status = 'active'
);

-- A production order materializes intermediates as ingredients with their own batches.
CREATE TABLE production_order (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  outlet_id       text NOT NULL,
  recipe_id       text NOT NULL REFERENCES recipe(id),
  qty_planned     numeric(18,4) NOT NULL,
  qty_produced    numeric(18,4),
  status          text NOT NULL DEFAULT 'planned',                    -- planned | in_progress | completed | cancelled
  started_at      timestamptz,
  completed_at    timestamptz,
  performed_by    text,
  warehouse_id    text REFERENCES warehouse(id),
  resulting_batch_id text REFERENCES batch(id),
  notes           text
);

-- ───────────────────────── Transfers ─────────────────────────

CREATE TABLE transfer_order (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  from_warehouse_id text NOT NULL REFERENCES warehouse(id),
  to_warehouse_id   text NOT NULL REFERENCES warehouse(id),
  status        text NOT NULL DEFAULT 'draft',                        -- draft | dispatched | received | cancelled
  dispatched_at timestamptz,
  received_at   timestamptz,
  dispatched_by text,
  received_by   text,
  notes         text
);

CREATE TABLE transfer_order_item (
  id            text PRIMARY KEY,
  transfer_id   text NOT NULL REFERENCES transfer_order(id) ON DELETE CASCADE,
  tenant_id     text NOT NULL,
  ingredient_id text NOT NULL REFERENCES ingredient(id),
  batch_id      text REFERENCES batch(id),                            -- specific batch transferred (if FEFO-tracked)
  qty           numeric(18,4) NOT NULL,
  qty_received  numeric(18,4),
  unit_cost     numeric(18,4)
);

-- ───────────────────────── Waste / disposal ─────────────────────────

CREATE TABLE waste_log (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  outlet_id     text NOT NULL,
  warehouse_id  text NOT NULL REFERENCES warehouse(id),
  ingredient_id text NOT NULL REFERENCES ingredient(id),
  batch_id      text REFERENCES batch(id),
  qty           numeric(18,4) NOT NULL,
  unit_cost     numeric(18,4) NOT NULL,
  total_value   numeric(18,4) NOT NULL,
  reason        text NOT NULL,                                        -- 'expired' | 'spoiled' | 'damaged' | 'spilled' | 'over-prep' | other
  performed_by  text NOT NULL,
  approved_by   text,
  evidence_url  text,                                                  -- optional photo
  occurred_at   timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Stock opname ─────────────────────────

CREATE TABLE opname_session (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  outlet_id     text NOT NULL,
  warehouse_id  text REFERENCES warehouse(id),                         -- NULL = all warehouses for outlet
  scope         text NOT NULL,                                        -- 'full' | 'partial' | 'cycle'
  category_filter text[],                                              -- for cycle counts
  status        text NOT NULL DEFAULT 'open',                         -- 'open' | 'counting' | 'review' | 'committed' | 'cancelled'
  lock_movements boolean NOT NULL DEFAULT false,                       -- if true, freeze stock_movement during count
  started_at    timestamptz NOT NULL DEFAULT now(),
  committed_at  timestamptz,
  performed_by  text NOT NULL,
  approved_by   text,
  total_variance_value numeric(18,4),
  notes         text
);

CREATE TABLE opname_count (
  id              text PRIMARY KEY,
  session_id      text NOT NULL REFERENCES opname_session(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  ingredient_id   text NOT NULL REFERENCES ingredient(id),
  warehouse_id    text NOT NULL REFERENCES warehouse(id),
  qty_system      numeric(18,4) NOT NULL,                              -- snapshot at session open
  qty_counted     numeric(18,4),
  qty_counted_2   numeric(18,4),                                        -- for blind-double-count
  variance        numeric(18,4) GENERATED ALWAYS AS (COALESCE(qty_counted,0) - qty_system) STORED,
  variance_value  numeric(18,4),
  reason          text,
  decision        text,                                                -- 'accept' | 'reject' | 'investigate'
  counted_by      text,
  evidence_url    text
);

CREATE INDEX opname_count_session ON opname_count(session_id);
```

### 8.4 The FEFO Allocation Algorithm

This is the second-hottest query in the system (after transaction commit). When POS commits a sale of "1 plate of Mie Ayam," the system must:

1. Look up the recipe → list of (ingredient, qty_required).
2. For each ingredient, allocate qty across batches in expiry order (FEFO).
3. Decrement each affected batch's `qty_remaining`.
4. Record one `stock_movement` per ingredient with one or more `stock_movement_batch_alloc` rows.
5. Update `ingredient_warehouse_balance.qty_on_hand`.

Pseudocode (run inside the POS commit transaction):

```sql
-- For each ingredient consumed by this sale:
WITH ranked AS (
  SELECT id, qty_remaining, expiry_date, unit_cost
  FROM batch
  WHERE tenant_id = :tid
    AND ingredient_id = :ing_id
    AND warehouse_id = :wh_id
    AND status = 'active'
    AND qty_remaining > 0
  ORDER BY expiry_date NULLS LAST, received_at  -- FEFO; FIFO when no expiry
  FOR UPDATE
),
needed AS ( SELECT :qty_needed::numeric AS qty )
SELECT id,
       LEAST(qty_remaining, GREATEST(0, qty - SUM(qty_remaining) OVER (ORDER BY expiry_date NULLS LAST, received_at ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING))) AS allocated_qty,
       unit_cost
FROM ranked, needed;
```

Reality check: this query is correct but expensive at high throughput. Optimization: precompute a running total in app code:

```ts
// Inside one Postgres tx
async function allocateFefo(ing_id, wh_id, qty_needed) {
  const batches = await tx.select().from(batch)
    .where(and(
      eq(batch.tenant_id, tid),
      eq(batch.ingredient_id, ing_id),
      eq(batch.warehouse_id, wh_id),
      eq(batch.status, 'active'),
      gt(batch.qty_remaining, 0)
    ))
    .orderBy(asc(batch.expiry_date), asc(batch.received_at))
    .for('update');

  const allocs: { batch_id, qty, unit_cost }[] = [];
  let remaining = qty_needed;
  for (const b of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, b.qty_remaining);
    allocs.push({ batch_id: b.id, qty: take, unit_cost: b.unit_cost });
    remaining -= take;
  }
  if (remaining > 0) {
    // Insufficient stock. Behavior is configurable per ingredient:
    //   - 'block' → throw INSUFFICIENT_STOCK, abort transaction.
    //   - 'warn'  → permit; create a movement that drives qty_on_hand negative;
    //     immediate alert to supervisor; tagged for opname review.
    if (ing.allow_negative_stock) {
      // synthesize an allocation against a "phantom batch" — not great, prefer just decrementing latest batch
      allocs.push({ batch_id: batches[batches.length-1]?.id ?? null, qty: remaining, unit_cost: ing.weighted_avg_cost });
      remaining = 0;
    } else {
      throw new BusinessError('INSUFFICIENT_STOCK', { ingredient_id: ing_id, required: qty_needed });
    }
  }

  // Apply
  for (const a of allocs) {
    if (a.batch_id) {
      await tx.update(batch).set({ qty_remaining: sql`qty_remaining - ${a.qty}` }).where(eq(batch.id, a.batch_id));
    }
  }
  return allocs;
}
```

**Why `FOR UPDATE`?** Without row-level locking on the batch rows, two concurrent sales of the same ingredient could both think there are 0.5 kg available and each allocate 0.4 kg, oversubscribing the batch. Locking per batch is fine — concurrency on a single ingredient is bounded by kitchen throughput.

**Why select all matching batches and not just the first one with enough stock?** A typical sale needs <100 g of beef; a typical batch holds 25 kg. One batch usually suffices. But for chained allocations (e.g., last 50 g in batch A, then 200 g into batch B), pulling all candidates upfront avoids a second roundtrip.

### 8.5 Recipe Explosion (Multi-Level BOM)

A product may have a recipe that consumes intermediates which themselves have recipes. Two strategies:

1. **Eager production**: intermediate is produced ahead of time via `production_order`, becomes a `batch` of an "ingredient-like" thing. The product recipe consumes that batch as a normal ingredient. This is the **default and recommended** path because it matches how kitchens actually operate (you don't make sauce per plate).
2. **Inline explosion**: at sale time, recursively explode `recipe_ingredient` rows where `intermediate_id IS NOT NULL` until all leaves are real `ingredient` rows. Used only for low-volume bespoke items where intermediate batching isn't worth it.

The recipe table supports both. The POS commit pipeline always calls `getEffectiveRecipe(product_id, variant_id, occurred_at)` which:
- Returns the active recipe with `effective_from <= occurred_at < effective_to`.
- For eager intermediates: returns leaves directly.
- For inline intermediates: recursively expands (with cycle detection) and folds qty multipliers. Hard cap depth = 5 to prevent runaway.

### 8.6 Goods Receipt → Batch Creation

When a Purchase Order (Engine 4) is received, the procurement module calls `inventory.createBatchFromGRN()`:

```
input: grn_id, [{ ingredient_id, qty, unit_cost, supplier_lot_no, expiry_date, warehouse_id }]
side effects (in one transaction):
  1. INSERT batch (per GRN line; batch_no = 'BT-' || YYYYMMDD || '-' || sequence)
  2. INSERT stock_movement (movement_type = 'in_grn', reference_type = 'goods_receipt', reference_id = grn_id)
  3. INSERT stock_movement_batch_alloc
  4. UPDATE ingredient_warehouse_balance += qty
  5. UPDATE ingredient.latest_buy_price, weighted_avg_cost (formula below)
  6. INSERT event_outbox: 'inventory.batch.created', 'inventory.stock.received'
```

**Weighted-average cost update:**

```
new_wac = (old_qty_on_hand * old_wac + received_qty * received_unit_cost) / (old_qty_on_hand + received_qty)
```

Computed and persisted atomically with the GRN. This is the cost basis used by COGS journals at the next sale.

### 8.7 Real-time COGS for Products

The PRD requires HPP per product to update in real time as ingredient prices change. Implementation:

```sql
-- Triggered when ingredient.weighted_avg_cost changes:
WITH affected_recipes AS (
  SELECT DISTINCT r.id, r.product_id, r.variant_id
  FROM recipe r
  JOIN recipe_ingredient ri ON ri.recipe_id = r.id
  WHERE ri.ingredient_id = :ing_id
    AND r.status = 'active'
    AND r.effective_to IS NULL
)
-- For each recipe, compute total cost = SUM(ri.qty * (1 + waste_factor) * ingredient.weighted_avg_cost)
-- Then UPDATE product.hpp_auto = total_cost / yield_qty
```

This runs in the AI worker on a debounced trigger (15-second window after a GRN), not on every individual mutation, to avoid hammering the DB on bulk receives.

### 8.8 Endpoint Catalog (Inventory)

| # | Method | Path | Permission | Notes |
|---|---|---|---|---|
| **Warehouses** ||||
| 1 | GET / POST / PATCH / DELETE | `/v2/warehouses` | `inv.warehouse.*` | |
| **Ingredients** ||||
| 2 | GET | `/v2/ingredients` | `inv.ingredient.read` | Filters incl. `q`, category, status, low-stock. |
| 3 | POST | `/v2/ingredients` | `inv.ingredient.write` | |
| 4 | GET | `/v2/ingredients/{id}` | `inv.ingredient.read` | Returns ingredient + balance per warehouse + active batches summary. |
| 5 | PATCH | `/v2/ingredients/{id}` | `inv.ingredient.write` | |
| 6 | DELETE | `/v2/ingredients/{id}` | `inv.ingredient.write` | Soft delete; rejects if has active batches > 0 or active recipe references. |
| 7 | POST | `/v2/ingredients:import` | `inv.ingredient.import` | Same async pipeline as products. |
| **Stock & balances** ||||
| 8 | GET | `/v2/stock` | `inv.stock.read` | Current on-hand by ingredient × warehouse. Filters: outlet, warehouse, ingredient, low-stock. |
| 9 | GET | `/v2/stock/{ingredient_id}/movements` | `inv.stock.read` | Card stok: paginated movements with running balance. |
| 10 | POST | `/v2/stock/adjustments` | `inv.stock.adjust` | Manual + or - adjustment with reason + approval. |
| 11 | POST | `/v2/stock/manual-receipt` | `inv.stock.write` | Stock-in without PO (rare). |
| 12 | POST | `/v2/stock/manual-issue` | `inv.stock.write` | Stock-out not from a sale (consumption for staff meal, marketing). |
| **Batches** ||||
| 13 | GET | `/v2/batches` | `inv.batch.read` | Filters: ingredient, status, expiry-window, supplier. |
| 14 | GET | `/v2/batches/{id}` | `inv.batch.read` | Batch detail + traceability (which transactions consumed it). |
| 15 | POST | `/v2/batches/{id}/recall` | `inv.batch.recall` | Mark recalled, block consumption, alert outlets. |
| 16 | POST | `/v2/batches/{id}/dispose` | `inv.waste.write` | Dispose remaining qty, log waste. |
| 17 | GET | `/v2/batches/expiring` | `inv.batch.read` | Items expiring in N days, grouped. |
| **Transfers** ||||
| 18 | POST | `/v2/transfers` | `inv.transfer.write` | Create draft transfer order. |
| 19 | POST | `/v2/transfers/{id}/dispatch` | `inv.transfer.write` | Confirm dispatch (creates `out_transfer` movements at source). |
| 20 | POST | `/v2/transfers/{id}/receive` | `inv.transfer.write` | Confirm receipt (creates `in_transfer` movements at destination + new batch records). |
| 21 | POST | `/v2/transfers/{id}/cancel` | `inv.transfer.write` | |
| **Waste** ||||
| 22 | POST | `/v2/waste` | `inv.waste.write` | Log waste; creates `out_waste` movement. |
| 23 | GET | `/v2/waste` | `inv.waste.read` | List with filters. |
| **Recipes** ||||
| 24 | GET / POST / PATCH | `/v2/recipes` | `inv.recipe.*` | A new PATCH bumps version (old version retained for past sales). |
| 25 | POST | `/v2/recipes/{id}/approve` | `inv.recipe.approve` | |
| 26 | POST | `/v2/recipes:import` | `inv.recipe.import` | Bulk recipe import. |
| 27 | POST | `/v2/recipes/{id}/cost-preview` | `inv.recipe.read` | Compute current HPP without committing. |
| **Production orders** ||||
| 28 | POST | `/v2/production-orders` | `inv.prod.write` | Plan an intermediate batch. |
| 29 | POST | `/v2/production-orders/{id}/start` | `inv.prod.write` | Reserve inputs. |
| 30 | POST | `/v2/production-orders/{id}/complete` | `inv.prod.write` | Consume inputs (out_production), create output batch (in_production). |
| 31 | POST | `/v2/production-orders/{id}/cancel` | `inv.prod.write` | Reverse reservations. |
| **Opname** ||||
| 32 | POST | `/v2/opname/sessions` | `inv.opname.write` | Open session. |
| 33 | GET | `/v2/opname/sessions/{id}/sheet` | `inv.opname.read` | Count sheet (with system qty hidden if blind mode). |
| 34 | POST | `/v2/opname/sessions/{id}/counts` | `inv.opname.write` | Submit counts (per-line or bulk). |
| 35 | POST | `/v2/opname/sessions/{id}/review` | `inv.opname.write` | Move to review state. |
| 36 | POST | `/v2/opname/sessions/{id}/commit` | `inv.opname.approve` | Apply variances as adjustments. |
| 37 | POST | `/v2/opname/sessions/{id}/cancel` | `inv.opname.write` | Discard without committing. |
| 38 | GET | `/v2/opname/sessions/{id}/report.pdf` | `inv.opname.read` | PDF. |
| **AI signals** ||||
| 39 | GET | `/v2/inventory/insights/stockout-prediction` | `inv.ai.read` | Per-ingredient predicted run-out date + confidence. Generated by ai-worker. |
| 40 | GET | `/v2/inventory/insights/waste-pattern` | `inv.ai.read` | Top waste items + drivers. |
| 41 | GET | `/v2/inventory/insights/shrinkage-anomaly` | `inv.ai.read` | Sales-vs-consumption variance. |

### 8.9 The Reconciliation Job

A daily cron (Cloud Scheduler → import-worker) executes:

```sql
-- For each (tenant, ingredient, warehouse):
WITH ledger AS (
  SELECT
    tenant_id, ingredient_id, warehouse_id,
    SUM(qty_change) AS qty_from_ledger
  FROM stock_movement
  GROUP BY 1,2,3
)
SELECT b.*, l.qty_from_ledger, b.qty_on_hand AS qty_in_balance,
       l.qty_from_ledger - b.qty_on_hand AS drift
FROM ingredient_warehouse_balance b
JOIN ledger l USING (tenant_id, ingredient_id, warehouse_id)
WHERE l.qty_from_ledger <> b.qty_on_hand;
```

Any drift > 0.0001 is logged, alerted, and the balance is recomputed from the ledger. Drift indicates a bug in the commit pipeline; should be zero in steady state.

### 8.10 Edge Cases

| Scenario | Behavior |
|---|---|
| Recipe missing for a sold product | POS commit logs a warning event but does NOT block the sale; missing recipe is reported in a daily exception report. The transaction's COGS for that line is recorded as `NULL` and the finance journal uses `ingredient.weighted_avg_cost` snapshot (lower confidence). |
| Negative stock from offline sale | Movement is recorded with `qty_change < qty_remaining`. `qty_on_hand` goes negative. Alert. Next opname must reconcile. |
| Batch with no expiry date | Falls back to FIFO (`received_at`). |
| Two warehouses in one outlet, FEFO across both? | No. FEFO is per warehouse. If you want cross-warehouse, do an internal transfer first. |
| Recipe edited mid-shift | New version becomes effective at `effective_from = now()`. Already-fired KDS tickets continue with the version that was active when fired. |
| Ingredient unit changes (kg → g) | Refused. Create a new ingredient or build a migration tool that rewrites recipes + batch quantities in one transaction. |
| Receipt of partial PO | Each receipt creates its own batch row(s). PO retains "qty outstanding" so subsequent receipts can append. |
| Disposal of expired batch | `out_waste` movement; batch.status = 'disposed'; qty_remaining set to 0. |
| Adjustment that crosses opname session boundary | Refused if session has `lock_movements = true`; otherwise allowed but logged with session reference for audit clarity. |
| Recipe with circular intermediate reference | Detected at recipe save time via DFS; refused. |
| Batch recall | All batches matching `(ingredient_id, supplier_lot_no)` set to `status='recalled'`, qty_remaining frozen, cannot be allocated. Affected products marked sold-out at outlets that hold the batch. |

---

## 9. Engine 6 — Finance + Tax (Drill-Down)

The finance module turns operational events (sales, receipts, payments, payroll, expenses) into a double-entry general ledger that produces standards-compliant statements (PSAK / SAK ETAP) and Indonesian tax-ready reports (PPN, PPh 21, PPh 23, PPh Final, BPJS, e-Faktur). Correctness here is non-negotiable: accountants and DJP officials will audit this output.

The PRD scope (§8) specifies:
- Chart of accounts with hierarchy.
- Auto-journal from POS, GRN, payroll, expenses.
- Real-time P&L, Balance Sheet, Cashflow.
- PPN keluaran/masukan, e-Faktur CSV format.
- PPh 21 with progressive bracket + PTKP.
- BPJS Ketenagakerjaan (JKK, JKM, JHT, JP) and BPJS Kesehatan.
- Bank reconciliation by CSV import.

### 9.1 Modeling Decision: Strict Double-Entry, Append-Only Journal

The journal table is append-only. Corrections are reversing entries, never edits. Every journal posts must satisfy `SUM(debit) = SUM(credit)` (enforced by a CHECK constraint over the lines, computed in app and verified by trigger). Period close locks all journals up to the cutoff: any further adjustment must be a new entry in a later period.

This is more conservative than the PRD's "manual journal entry approval workflow" alone — it adds the DB-level invariants that make audit possible in the first place.

### 9.2 ERD

```
   chart_of_account ── (parent_id self-ref)
            │
            ▼
   journal ──────────── journal_line
                              │
                              └──▶ chart_of_account

   tax_period ── tax_invoice (e-Faktur output)
   fiscal_period ── period_close

   bank_account
   bank_statement_line ── reconciliation_match ── journal_line
   expense_category
   expense ── expense_receipt
   asset ── asset_depreciation_schedule
```

### 9.3 Chart of Accounts

The default seed for an Indonesian F&B tenant matches SAK ETAP and is loaded at tenant provisioning:

| Code | Name | Type | Normal Balance |
|---|---|---|---|
| 1-1000 | Kas | Asset | Debit |
| 1-1100 | Kas Petty (per outlet) | Asset | Debit |
| 1-1200 | Bank — BCA | Asset | Debit |
| 1-1300 | Bank — Mandiri | Asset | Debit |
| 1-1400 | Piutang Usaha (AR) | Asset | Debit |
| 1-1500 | Persediaan Bahan Baku | Asset | Debit |
| 1-1600 | Persediaan Barang Jadi | Asset | Debit |
| 1-1900 | PPN Masukan | Asset | Debit |
| 1-2000 | Aset Tetap | Asset | Debit |
| 1-2100 | Akumulasi Penyusutan | Contra-Asset | Credit |
| 2-1000 | Hutang Usaha (AP) | Liability | Credit |
| 2-1100 | Hutang Pajak — PPN Keluaran | Liability | Credit |
| 2-1200 | Hutang Pajak — PPh 21 | Liability | Credit |
| 2-1300 | Hutang Pajak — PPh 23 | Liability | Credit |
| 2-1400 | Hutang BPJS | Liability | Credit |
| 2-2000 | Pendapatan Diterima Dimuka (deposit) | Liability | Credit |
| 3-1000 | Modal | Equity | Credit |
| 3-2000 | Laba Ditahan | Equity | Credit |
| 4-1000 | Pendapatan Penjualan — Food | Revenue | Credit |
| 4-1100 | Pendapatan Penjualan — Beverage | Revenue | Credit |
| 4-1200 | Pendapatan Service Charge | Revenue | Credit |
| 4-1300 | Diskon Penjualan (contra) | Contra-Revenue | Debit |
| 4-1400 | Refund Penjualan (contra) | Contra-Revenue | Debit |
| 5-1000 | HPP — Food | Expense | Debit |
| 5-1100 | HPP — Beverage | Expense | Debit |
| 6-1000 | Gaji & Tunjangan | Expense | Debit |
| 6-1100 | Sewa | Expense | Debit |
| 6-1200 | Listrik, Air, Gas | Expense | Debit |
| 6-1300 | Marketing | Expense | Debit |
| 6-1400 | Penyusutan | Expense | Debit |
| 6-1900 | Kerugian Stok / Waste | Expense | Debit |
| 6-2000 | Beban Pajak | Expense | Debit |

Custom accounts can be added; codes follow the dotted-prefix scheme.

### 9.4 DDL — Finance Schema

```sql
-- ───────────────────────── Chart of accounts ─────────────────────────

CREATE TABLE chart_of_account (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  code            text NOT NULL,                                     -- '1-1000'
  name            text NOT NULL,
  type            text NOT NULL,                                     -- 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | 'contra_asset' | 'contra_revenue'
  normal_balance  text NOT NULL,                                     -- 'debit' | 'credit'
  parent_id       text REFERENCES chart_of_account(id),
  is_postable     boolean NOT NULL DEFAULT true,                     -- false for headers
  is_system       boolean NOT NULL DEFAULT false,                    -- can't be deleted
  cash_flow_class text,                                              -- 'operating' | 'investing' | 'financing' (for cashflow statement)
  outlet_scope    text,                                              -- 'global' | 'per_outlet'
  outlet_id       text,                                              -- if per_outlet
  is_active       boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, code, outlet_id)
);

-- ───────────────────────── Fiscal periods ─────────────────────────

CREATE TABLE fiscal_period (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  year        int NOT NULL,
  month       int NOT NULL,                                          -- 1..12
  starts_at   timestamptz NOT NULL,                                  -- in tenant timezone, stored UTC
  ends_at     timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'open',                          -- 'open' | 'closing' | 'closed'
  closed_at   timestamptz,
  closed_by   text,
  UNIQUE (tenant_id, year, month)
);

-- ───────────────────────── Journals ─────────────────────────

CREATE TABLE journal (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  period_id       text NOT NULL REFERENCES fiscal_period(id),
  outlet_id       text,
  journal_type    text NOT NULL,                                     -- 'sale' | 'purchase' | 'payment' | 'receipt' | 'payroll' | 'adjustment' | 'opening' | 'closing' | 'reversing'
  source_type     text,                                              -- 'transaction' | 'goods_receipt' | 'expense' | 'payroll' | 'opname' | 'manual'
  source_id       text,
  reference_no    text NOT NULL,                                     -- 'JR-202605-00012'
  date            date NOT NULL,                                     -- accounting date (in tenant TZ)
  description     text,
  total_debit     numeric(18,4) NOT NULL,
  total_credit    numeric(18,4) NOT NULL,
  status          text NOT NULL DEFAULT 'draft',                     -- 'draft' | 'posted' | 'reversed'
  posted_at       timestamptz,
  posted_by       text,
  reversed_by_journal_id text REFERENCES journal(id),
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (total_debit = total_credit)
);

CREATE INDEX journal_period ON journal(tenant_id, period_id, status);
CREATE INDEX journal_source ON journal(source_type, source_id);
CREATE INDEX journal_date ON journal(tenant_id, date);

-- Append-only invariant: only insert and update of status/reversed_by_journal_id allowed.
-- Enforce at app + revoke UPDATE on most columns at DB.

CREATE TABLE journal_line (
  id              text PRIMARY KEY,
  journal_id      text NOT NULL REFERENCES journal(id) ON DELETE RESTRICT,
  tenant_id       text NOT NULL,
  account_id      text NOT NULL REFERENCES chart_of_account(id),
  outlet_id       text,
  debit           numeric(18,4) NOT NULL DEFAULT 0,
  credit          numeric(18,4) NOT NULL DEFAULT 0,
  description     text,
  -- analytical dimensions for slicing
  customer_id     text,
  supplier_id     text,
  product_id      text,
  ingredient_id   text,
  employee_id     text,
  cost_center     text,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);

CREATE INDEX jl_journal ON journal_line(journal_id);
CREATE INDEX jl_account_period
  ON journal_line(account_id, journal_id);

-- ───────────────────────── Period close ─────────────────────────

CREATE TABLE period_close (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  period_id       text NOT NULL REFERENCES fiscal_period(id),
  closed_by       text NOT NULL,
  closed_at       timestamptz NOT NULL DEFAULT now(),
  pre_close_pl_snapshot jsonb,
  pre_close_balance_snapshot jsonb,
  reverse_unposted boolean NOT NULL DEFAULT true,
  notes           text
);

-- ───────────────────────── Bank accounts ─────────────────────────

CREATE TABLE bank_account (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  account_code  text NOT NULL,                                       -- COA code mapping
  bank_name     text NOT NULL,
  account_no    text NOT NULL,
  account_holder text,
  currency      text NOT NULL DEFAULT 'IDR',
  is_active     boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, bank_name, account_no)
);

CREATE TABLE bank_statement_import (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  bank_account_id text NOT NULL REFERENCES bank_account(id),
  imported_by   text NOT NULL,
  source_url    text NOT NULL,
  format        text NOT NULL,                                       -- 'bca-csv' | 'mandiri-csv' | 'mt940' | 'manual'
  period_from   date,
  period_to     date,
  total_lines   int,
  matched_lines int,
  status        text NOT NULL DEFAULT 'processing',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_statement_line (
  id              text PRIMARY KEY,
  import_id       text NOT NULL REFERENCES bank_statement_import(id),
  tenant_id       text NOT NULL,
  bank_account_id text NOT NULL REFERENCES bank_account(id),
  txn_date        date NOT NULL,
  amount          numeric(18,4) NOT NULL,                            -- signed: + credit to bank, - debit from bank
  description     text,
  reference       text,
  balance_after   numeric(18,4),
  matched_journal_line_id text REFERENCES journal_line(id),
  matched_at      timestamptz,
  matched_by      text,
  status          text NOT NULL DEFAULT 'unmatched'                  -- 'unmatched' | 'matched' | 'flagged' | 'ignored'
);

CREATE INDEX bsl_unmatched ON bank_statement_line(tenant_id, bank_account_id, status, txn_date);

-- ───────────────────────── Expenses ─────────────────────────

CREATE TABLE expense_category (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  name        text NOT NULL,
  account_id  text NOT NULL REFERENCES chart_of_account(id),         -- mapping to expense COA
  is_recurring boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, name)
);

CREATE TABLE expense (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  outlet_id       text,
  category_id     text NOT NULL REFERENCES expense_category(id),
  date            date NOT NULL,
  description     text NOT NULL,
  amount_subtotal numeric(18,4) NOT NULL,
  ppn_input_amount numeric(18,4) NOT NULL DEFAULT 0,                  -- claimable PPN masukan
  total_amount    numeric(18,4) NOT NULL,
  payment_method  text NOT NULL,                                     -- 'cash' | 'bank_transfer' | 'credit_card' | 'pending_ap'
  bank_account_id text REFERENCES bank_account(id),
  supplier_id     text,
  npwp_supplier   text,
  faktur_pajak_no text,                                              -- for PPN masukan tracking
  status          text NOT NULL DEFAULT 'submitted',                 -- 'draft' | 'submitted' | 'approved' | 'paid' | 'rejected'
  approved_by     text,
  posted_journal_id text REFERENCES journal(id),
  notes           text,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE expense_receipt (
  id          text PRIMARY KEY,
  expense_id  text NOT NULL REFERENCES expense(id) ON DELETE CASCADE,
  tenant_id   text NOT NULL,
  storage_url text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Tax ─────────────────────────

CREATE TABLE tax_period (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  tax_type    text NOT NULL,                                         -- 'ppn' | 'pph21' | 'pph23' | 'pph25' | 'pph_final' | 'bpjs_tk' | 'bpjs_ks'
  year        int NOT NULL,
  month       int NOT NULL,
  status      text NOT NULL DEFAULT 'open',                          -- 'open' | 'reported' | 'paid'
  total_due   numeric(18,4),
  reported_at timestamptz,
  paid_at     timestamptz,
  reference   text,                                                  -- DJP receipt / BPN
  UNIQUE (tenant_id, tax_type, year, month)
);

CREATE TABLE tax_invoice (
  id              text PRIMARY KEY,                                  -- internal
  tenant_id       text NOT NULL,
  faktur_pajak_no text NOT NULL,                                     -- DJP-issued, format 010.000-25.00000001
  type            text NOT NULL,                                     -- 'output' | 'input'
  date            date NOT NULL,
  buyer_name      text,
  buyer_npwp      text,
  buyer_address   text,
  reference_type  text NOT NULL,                                     -- 'transaction' | 'expense'
  reference_id    text NOT NULL,
  dpp             numeric(18,4) NOT NULL,                            -- Dasar Pengenaan Pajak (taxable base)
  ppn             numeric(18,4) NOT NULL,                            -- 11% of DPP
  status          text NOT NULL DEFAULT 'draft',
  uploaded_to_djp boolean NOT NULL DEFAULT false,
  uploaded_at     timestamptz,
  csv_export_id   text,                                              -- batch in which this was exported
  UNIQUE (tenant_id, faktur_pajak_no)
);

CREATE TABLE tax_csv_export (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  period_id   text NOT NULL REFERENCES tax_period(id),
  type        text NOT NULL,                                         -- 'efaktur_output' | 'efaktur_input' | 'espt_pph21' | ...
  storage_url text NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  generated_by text NOT NULL
);

-- ───────────────────────── PPh 21 (employee tax) tables in HR module ─────────────────────────
-- See §12 (HR) for employee, payroll_run, payroll_line; the journal posting is in finance.

-- ───────────────────────── Assets ─────────────────────────

CREATE TABLE asset (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  outlet_id       text,
  code            text NOT NULL,
  name            text NOT NULL,
  category        text,                                              -- 'kitchen_equipment' | 'furniture' | 'vehicle' | 'electronics'
  acquisition_date date NOT NULL,
  acquisition_cost numeric(18,4) NOT NULL,
  salvage_value    numeric(18,4) NOT NULL DEFAULT 0,
  useful_life_months int NOT NULL,
  depreciation_method text NOT NULL DEFAULT 'straight_line',         -- 'straight_line' | 'declining_balance'
  status          text NOT NULL DEFAULT 'active',                    -- 'active' | 'disposed'
  account_id      text NOT NULL REFERENCES chart_of_account(id),
  accumulated_dep_account_id text REFERENCES chart_of_account(id),
  depreciation_account_id text REFERENCES chart_of_account(id),
  disposed_at     date,
  disposal_value  numeric(18,4),
  UNIQUE (tenant_id, code)
);

CREATE TABLE asset_depreciation (
  id          text PRIMARY KEY,
  asset_id    text NOT NULL REFERENCES asset(id),
  tenant_id   text NOT NULL,
  period_id   text NOT NULL REFERENCES fiscal_period(id),
  amount      numeric(18,4) NOT NULL,
  posted_journal_id text REFERENCES journal(id),
  posted_at   timestamptz,
  UNIQUE (asset_id, period_id)
);
```

### 9.5 Auto-Journal Recipes

Each business event maps to a deterministic journal pattern. Examples:

#### 9.5.1 POS Transaction Sale (cash, dine-in)

Sale of food Rp 100,000, beverage Rp 25,000, service charge 5%, PPN 11% (inclusive), with cash payment Rp 138,738 (rounded to 100):

```
Subtotal:        125,000
Service Charge:    6,250
DPP (taxable):   131,250 (subtotal + SC, since SC is a service)
PPN inclusive ⇒  Grand price 145,688, of which:
   - Net revenue 131,250
   - PPN keluaran 14,438
Customer gives 145,700 cash → change 12, but rounding setting "down to 100" → grand_total 145,700, change 0
Actually with rounding-down on grand_total: 145,688 → 145,600, customer pays 145,600.

Journal (simplified):
  Dr  Kas Petty (1-1100)            145,600.00
       Cr  Pendapatan Penjualan Food (4-1000)       100,000.00
       Cr  Pendapatan Penjualan Beverage (4-1100)    25,000.00
       Cr  Pendapatan Service Charge (4-1200)         6,250.00
       Cr  Hutang PPN Keluaran (2-1100)              14,350.00
       Cr  Pembulatan Pendapatan (penalty/gain)        — 0.00 to 88.00
```

The COGS legs run as a separate paired journal line within the same `journal` (or split into a sister journal — modelled as separate to keep lines readable):

```
  Dr  HPP Food (5-1000)               42,000.00       (sum of beverage hpp)
  Dr  HPP Beverage (5-1100)           10,000.00
       Cr  Persediaan Bahan Baku (1-1500)             52,000.00
```

#### 9.5.2 POS Sale (split payment: 50k cash, 50k QRIS, 45,600 ewallet)

Same as above but the cash leg splits into three debits, one per method, each posting to the right cash/clearing account:

```
  Dr  Kas Petty (1-1100)                50,000.00
  Dr  Bank Clearing — QRIS Midtrans      50,000.00     (will move to bank when settled)
  Dr  Bank Clearing — GoPay              45,600.00
       Cr ... revenue and tax legs as before ...
```

A scheduled job reconciles clearing accounts to actual bank deposits using the bank statement match.

#### 9.5.3 Goods Receipt from Supplier (with PPN masukan)

Received Rp 5,000,000 of beef + Rp 550,000 PPN. Payment terms NET-30 (becomes AP):

```
  Dr  Persediaan Bahan Baku (1-1500)   5,000,000.00
  Dr  PPN Masukan (1-1900)               550,000.00
       Cr  Hutang Usaha (2-1000)                       5,550,000.00
```

When supplier paid by bank transfer:

```
  Dr  Hutang Usaha                     5,550,000.00
       Cr  Bank Mandiri (1-1300)                       5,550,000.00
```

#### 9.5.4 Refund of a Closed Sale

A 50,000 partial refund returned to original cash payment:

```
  Dr  Refund Penjualan (4-1400, contra)    45,045.05
  Dr  Hutang PPN Keluaran (2-1100)          4,954.95     (reduce PPN owed)
       Cr  Kas Petty (1-1100)                            50,000.00
```

Plus reversal of the COGS portion proportional to the refunded items, if `return_to_stock = true`:

```
  Dr  Persediaan Bahan Baku (1-1500)          22,000.00
       Cr  HPP Food (5-1000)                              22,000.00
```

#### 9.5.5 Payroll

For one employee: gross 5,000,000, transport 500,000, BPJS deduction 100,000, PPh21 250,000, take-home 5,150,000:

```
  Dr  Gaji & Tunjangan (6-1000)           5,500,000.00
       Cr  Hutang BPJS (2-1400)                            100,000.00
       Cr  Hutang PPh 21 (2-1200)                          250,000.00
       Cr  Bank BCA (1-1200)                            5,150,000.00
```

(Multiplied across all employees in the payroll run.)

### 9.5.6 Asset Depreciation (monthly)

Equipment cost 24,000,000, 24 months straight-line, monthly depreciation 1,000,000:

```
  Dr  Beban Penyusutan (6-1400)           1,000,000.00
       Cr  Akumulasi Penyusutan (1-2100)                   1,000,000.00
```

A cron job posts these on the 1st of each month for all active assets.

### 9.6 Journal-Posting Service (in-process)

```ts
// Called from POS commit, GRN, expense approval, payroll commit, adjustment
async function postJournal(tx, input: {
  type, sourceType, sourceId, date, outletId,
  description,
  lines: { account_code, debit?, credit?, dimensions? }[]
}): Promise<journal> {
  // 1. resolve account_id from code per tenant + outlet scope
  // 2. assert balance: sum debit == sum credit (BigInt math, not float)
  // 3. determine fiscal_period from date; reject if period.status='closed'
  // 4. INSERT journal (status='posted')
  // 5. INSERT journal_line[]
  // 6. assert sum invariant by trigger as belt-and-suspenders
  // 7. INSERT event_outbox 'finance.journal.posted'
  // 8. return the persisted journal
}
```

This service is the **only** path to write journals. It is exposed only as an internal module API; no HTTP endpoint posts journals directly except `POST /v2/journals/manual` (with elevated permission `finance.journal.manual_post`), which calls the same service.

### 9.7 Period Close

Closing a period (e.g., May 2026):

```
1. Verify all draft journals in the period are either posted or discarded.
2. Verify bank reconciliation is complete (or override with reason).
3. Verify all expense.status='approved' or 'paid' (no orphan submitted).
4. Verify no opname session is still open in the period.
5. Compute closing balances per account.
6. Generate closing journal:
   - Close revenue/expense accounts to "Laba Periode Berjalan" (an equity sub-account).
   - This zeros out P&L accounts for the next period.
7. Update fiscal_period.status='closed'.
8. Snapshot full P&L and Balance Sheet to period_close.
9. Subsequent attempts to post in this period are refused with PERIOD_CLOSED.
```

Reopening a closed period requires `finance.period.reopen` permission and creates an audit log entry.

### 9.8 Financial Statement Generation

The three required statements compute from the journal lines. All are real-time, but cached for 60s in Redis to avoid hammering on dashboard refreshes.

#### 9.8.1 P&L (Laporan Laba Rugi)

```sql
WITH lines_in_period AS (
  SELECT jl.account_id, jl.outlet_id, jl.debit, jl.credit
  FROM journal_line jl
  JOIN journal j ON j.id = jl.journal_id
  WHERE j.tenant_id = :tid
    AND j.status = 'posted'
    AND j.date BETWEEN :from AND :to
    AND (:outlet_id IS NULL OR jl.outlet_id = :outlet_id)
)
SELECT a.code, a.name, a.type,
       SUM(CASE
             WHEN a.normal_balance = 'credit' THEN credit - debit
             ELSE debit - credit
           END) AS net
FROM lines_in_period l
JOIN chart_of_account a ON a.id = l.account_id
WHERE a.type IN ('revenue','expense','contra_revenue')
GROUP BY a.code, a.name, a.type
ORDER BY a.code;
```

Then formatted into:

```
Pendapatan
  Penjualan Food          1,000,000,000
  Penjualan Beverage        250,000,000
  Service Charge             62,500,000
  (Diskon)                  (15,000,000)
  (Refund)                   (3,000,000)
  Pendapatan Bersih       1,294,500,000

HPP
  HPP Food                 (420,000,000)
  HPP Beverage              (62,500,000)
  Total HPP                (482,500,000)

Laba Kotor                  812,000,000

Beban Operasional
  Gaji & Tunjangan          (180,000,000)
  Sewa                       (50,000,000)
  ...
  Total Beban               (320,000,000)

Laba Sebelum Pajak          492,000,000
PPh Badan                   (123,000,000)
Laba Bersih                 369,000,000
```

#### 9.8.2 Balance Sheet (Neraca)

```sql
SELECT a.code, a.name, a.type,
       SUM(CASE WHEN a.normal_balance = 'debit' THEN debit - credit ELSE credit - debit END) AS balance
FROM journal_line jl
JOIN journal j ON j.id = jl.journal_id
JOIN chart_of_account a ON a.id = jl.account_id
WHERE j.tenant_id = :tid AND j.status = 'posted' AND j.date <= :as_of
  AND a.type IN ('asset','liability','equity','contra_asset')
GROUP BY a.code, a.name, a.type;
```

Plus the period's net income (equity adjustment).

Validation invariant (CI test): `sum(asset balances) - sum(contra_asset) == sum(liability + equity + retained earnings + period net income)`. Mismatch is a fatal bug.

#### 9.8.3 Cashflow (Laporan Arus Kas) — Indirect Method

Indirect method derives cashflow from net income + non-cash adjustments + working-capital changes. Implementation: one SQL query per section (operating, investing, financing) using `chart_of_account.cash_flow_class` to slice. Requires opening + closing balances per period, hence the `period_close.pre_close_balance_snapshot`.

### 9.9 Indonesian Tax: PPN Engine

Per PRD §8.5.1. Two flows:

**Output PPN (PPN Keluaran)** — generated automatically from each `transaction` whose customer is registered (NPWP captured) or where the tenant is PKP and outputs e-Faktur for all sales:

```
1. On transaction commit, compute DPP = subtotal + service_charge - discount.
2. PPN = DPP * 11% (or override per outlet/product tax_class).
3. INSERT tax_invoice (type='output', status='draft', faktur_pajak_no=NULL).
4. faktur_pajak_no is allocated when CSV export is requested (DJP issues number ranges to the PKP merchant; the merchant allocates from their reserved range).
```

**Input PPN (PPN Masukan)** — captured per `expense` with `faktur_pajak_no` field. PPN masukan is debited to account `1-1900`. At month end:

```
PPN payable = sum(PPN keluaran for period) - sum(PPN masukan for period, validated)
If positive: DJP debt; closing journal moves from 1-1900 net of 2-1100.
If negative: claim refund or credit forward; treated as asset on next period.
```

#### 9.9.1 e-Faktur CSV Export

DJP's e-Faktur application accepts a specific CSV format. We generate it server-side as part of `POST /v2/tax/exports/efaktur`:

```csv
FK,KD_JENIS_TRANSAKSI,FG_PENGGANTI,NOMOR_FAKTUR,MASA_PAJAK,TAHUN_PAJAK,...
LT,...
OF,...
```

(Actual columns per DJP spec, kept in `packages/contracts/efaktur.ts` as a stable schema.) The output is a ZIP of three files (FK, LT, OF) per period. We never auto-upload to DJP; we provide the file for the tenant to upload manually (DJP's portal requires login).

### 9.10 PPh 21 (Employee Income Tax)

Computed monthly per employee in the HR module's payroll run. Algorithm (simplified, per UU PPh latest brackets):

```
1. Annualize gross: bruto_setahun = (gross_monthly + tunjangan + komisi) * 12 + THR + bonus
2. Subtract biaya jabatan: min(5% * bruto, 6_000_000)
3. Subtract iuran pensiun (JHT employee, BPJS Kesehatan employee)
4. Net = bruto_setahun - biaya jabatan - iuran
5. Subtract PTKP per status (TK/0, K/0, K/1, K/2, K/3, K/I/0, ...):
   PTKP_table:
     TK/0 = 54_000_000 (single, no dependents)
     K/0  = 58_500_000 (married)
     K/1  = 63_000_000
     K/2  = 67_500_000
     K/3  = 72_000_000
     ...   (combined K/I if both spouses work)
6. PKP = max(0, Net - PTKP)
7. PPh setahun = progressive(PKP):
     0–60_000_000:        5%
     60_000_001–250M:    15%
     250_000_001–500M:   25%
     500_000_001–5B:     30%
     >5B:                35%
8. PPh bulan = PPh setahun / 12
```

Edge cases (bonus payment month, end-of-employment YTD recalculation, foreign employees with KITAS) are encoded as exceptions to step 7. Each rule is a function in `packages/finance/pph21/` with unit tests against DJP example datasets.

### 9.11 BPJS

Two programs, multiple sub-programs:

| Program | Component | Employer % | Employee % | Cap (Rp/month wage base) |
|---|---|---|---|---|
| BPJS Ketenagakerjaan | JKK (work accident) | 0.24–1.74 (per risk class) | 0 | none |
| | JKM (death) | 0.30 | 0 | none |
| | JHT (old-age savings) | 3.70 | 2.00 | none |
| | JP (pension) | 2.00 | 1.00 | 9,559,600 (2024 cap; periodically updated) |
| BPJS Kesehatan | Health | 4.00 | 1.00 | 12,000,000 |

Stored as a configurable rates table with effective dates so historical runs can recompute.

```sql
CREATE TABLE bpjs_rates (
  id              text PRIMARY KEY,
  tenant_id       text,                                              -- NULL = system default
  program         text NOT NULL,                                     -- 'jkk' | 'jkm' | 'jht' | 'jp' | 'kesehatan'
  effective_from  date NOT NULL,
  effective_to    date,
  employer_pct    numeric(5,3) NOT NULL,
  employee_pct    numeric(5,3) NOT NULL,
  wage_cap        numeric(18,4),
  notes           text
);
```

When law changes (it does, ~every 1–2 years), insert new rows with `effective_from`. Past payroll runs are immutable; future runs use new rates.

### 9.12 Bank Reconciliation

Workflow:
1. User uploads CSV (per-bank format adapter parses to canonical `bank_statement_line[]`).
2. System auto-matches each line to a journal line by:
   - Exact amount + date ± 2 days + reference contains
   - Falls back to amount + date if reference missing
3. UI shows side-by-side: bank lines (left) ↔ journal lines (right). User confirms or manually links.
4. Confirmed matches set `bank_statement_line.matched_journal_line_id`.
5. Unmatched bank lines become candidates for new journal entries (bank fees, interest income).
6. Unmatched journal lines (e.g., uncashed customer cheques) are flagged for follow-up.

### 9.13 Endpoint Catalog (Finance)

| # | Method | Path | Permission | Notes |
|---|---|---|---|---|
| **CoA** ||||
| 1 | GET / POST / PATCH / DELETE | `/v2/coa` | `fin.coa.*` | Soft delete only if no journal lines reference. |
| 2 | POST | `/v2/coa:import` | `fin.coa.import` | Import from XLSX. |
| **Journals** ||||
| 3 | GET | `/v2/journals` | `fin.journal.read` | Filters: period, type, source, account, date range. |
| 4 | GET | `/v2/journals/{id}` | `fin.journal.read` | With lines. |
| 5 | POST | `/v2/journals/manual` | `fin.journal.manual_post` | Manual entry; balance enforced. |
| 6 | POST | `/v2/journals/{id}/reverse` | `fin.journal.reverse` | Creates a reversing journal in current period. |
| 7 | GET | `/v2/general-ledger/{accountCode}` | `fin.ledger.read` | All movements for an account, paginated. |
| 8 | GET | `/v2/trial-balance` | `fin.report.read` | All accounts with debit/credit balances. |
| **Periods** ||||
| 9 | POST | `/v2/periods/{id}/close` | `fin.period.close` | Triggers period close workflow. |
| 10 | POST | `/v2/periods/{id}/reopen` | `fin.period.reopen` | Audited reopen. |
| **Reports** ||||
| 11 | GET | `/v2/reports/profit-loss` | `fin.report.read` | Real-time P&L. |
| 12 | GET | `/v2/reports/balance-sheet` | `fin.report.read` | |
| 13 | GET | `/v2/reports/cashflow` | `fin.report.read` | |
| 14 | GET | `/v2/reports/equity-changes` | `fin.report.read` | |
| 15 | GET | `/v2/reports/{any}.pdf` | `fin.report.export` | All reports have a `.pdf` form rendered by pdf-worker. |
| 16 | GET | `/v2/reports/{any}.xlsx` | `fin.report.export` | |
| **Bank** ||||
| 17 | GET / POST / PATCH | `/v2/bank-accounts` | `fin.bank.*` | |
| 18 | POST | `/v2/bank-accounts/{id}/statements:import` | `fin.bank.recon` | Async; returns import job id. |
| 19 | GET | `/v2/bank-accounts/{id}/statement-lines` | `fin.bank.recon` | With match status. |
| 20 | POST | `/v2/bank-statement-lines/{id}/match` | `fin.bank.recon` | Confirm a match. |
| 21 | POST | `/v2/bank-statement-lines/{id}/create-journal` | `fin.bank.recon` | Create a journal from an unmatched line. |
| **Expenses** ||||
| 22 | GET / POST / PATCH | `/v2/expenses` | `fin.expense.*` | |
| 23 | POST | `/v2/expenses/{id}/approve` | `fin.expense.approve` | Posts journal. |
| 24 | POST | `/v2/expenses/{id}/pay` | `fin.expense.pay` | Records payment. |
| **Tax** ||||
| 25 | GET | `/v2/tax/ppn/summary` | `fin.tax.read` | Output - input for period. |
| 26 | POST | `/v2/tax/ppn/exports/efaktur` | `fin.tax.export` | Generates the e-Faktur ZIP. |
| 27 | GET | `/v2/tax/pph21/employees` | `fin.tax.read` | Per-employee PPh 21 for period. |
| 28 | GET | `/v2/tax/pph21/1721-a1.pdf` | `fin.tax.export` | Annual form. |
| 29 | GET | `/v2/tax/calendar` | `fin.tax.read` | Upcoming tax deadlines. |
| **Assets** ||||
| 30 | GET / POST / PATCH / DELETE | `/v2/assets` | `fin.asset.*` | |
| 31 | POST | `/v2/assets/{id}/dispose` | `fin.asset.write` | Posts disposal journal. |
| 32 | POST | `/v2/assets:run-depreciation` | `fin.asset.depreciate` | Manual trigger; cron does this monthly. |

### 9.14 Edge Cases

| Scenario | Behavior |
|---|---|
| Refund of a sale that crossed period boundary | Refund posts in current period as a contra-revenue + contra-tax. Original period is not retroactively edited. |
| Discrepancy after import of bank CSV (missing line) | UI flags missing days; user must investigate. We don't auto-create journals for unmatched lines. |
| User attempts to post a journal in a closed period | Refused with `PERIOD_CLOSED`. |
| BPJS rate change mid-month | Rates are date-effective; payroll for that month uses rate effective on the period's first day (configurable). |
| Currency: invoice in USD from a foreign supplier | Stored with `currency='USD'` and `fx_rate` snapshot at GRN date. Journals always post in IDR using the snapshot. Subsequent FX gains/losses on AP settlement post to a "Selisih Kurs" account. |
| PPN-exempt items (some food categories) | `tax_class` on product specifies; sale generates DPP without PPN, no `tax_invoice`. |
| Customer disputes journal accuracy | All journals reference `source_type` + `source_id`; drill back to the operational document for forensic context. |
| Imbalanced journal somehow inserted | DB CHECK + trigger refuse it. App raises 500. Investigation required. |
| Duplicate expense entry (same supplier invoice number) | Duplicate detection on `(supplier_id, faktur_pajak_no)` warns; allow override. |

---

## 10. Cross-Engine Flows

The four drilled-down engines are not independent. The flows below show how they compose. Each is presented as a sequence; transactional boundaries (single Postgres transaction vs. async via outbox) are explicit.

### 10.1 POS Sale Commit (POS → Inventory → Finance)

The single most important flow. End-to-end, must be atomic.

```
Actor               api                       db                                   bus
  │                  │                          │                                    │
  │── POST /tx/pay ─▶│                          │                                    │
  │                  │── BEGIN; SET app.tid ───▶│                                    │
  │                  │── SELECT tx FOR UPDATE ─▶│                                    │
  │                  │  (validates state, paid_total >= grand_total)                 │
  │                  │── For each item:                                              │
  │                  │     getEffectiveRecipe(product, occurred_at)                  │
  │                  │     For each ingredient:                                      │
  │                  │       allocateFefo(ing, wh, qty)  ◀── batch SELECT FOR UPDATE │
  │                  │       UPDATE batch.qty_remaining                              │
  │                  │       INSERT stock_movement, stock_movement_batch_alloc       │
  │                  │       UPDATE ingredient_warehouse_balance                     │
  │                  │     compute hpp_unit_total per item                           │
  │                  │     UPDATE transaction_item.hpp_unit                          │
  │                  │── postJournal(sale)  (revenue + PPN + clearing per method)    │
  │                  │── postJournal(cogs)  (HPP + persediaan)                       │
  │                  │── UPDATE transaction status='paid', paid_at=now()             │
  │                  │── INSERT event_outbox: pos.transaction.committed,             │
  │                  │      inventory.stock.consumed, finance.journal.posted         │
  │                  │── COMMIT ───────────────▶│                                    │
  │                  │                                                               │
  │                  │── outbox relay (separate process polling) ───────────────────▶│
  │                  │                                                               │── ai-worker (fraud check, sales pattern)
  │                  │                                                               │── webhook-dispatcher
  │                  │                                                               │── kds notification (already done synchronously)
  │◀── 200 with tx ──│                                                               │── dashboard pubsub (real-time CEO dashboard)
```

If any step fails, the entire transaction rolls back: no stock consumed, no journal, transaction stays `open`. The POS UI shows an error and the cashier retries (idempotency key ensures replay safety).

**Latency budget for this commit:** target 250 ms p95 inside the DB transaction, total p95 < 500 ms client-perceived. Achieved by:
- Indexed lookups (FEFO uses `batch_fefo` index).
- Bulk INSERT for movements and journal lines (one statement, multiple values).
- No N+1: recipe explosion done in one read pass with JOINs.
- COGS computed in-memory from already-fetched data.

### 10.2 Goods Receipt (Procurement → Inventory → Finance)

```
1. POST /v2/goods-receipts (procurement)
   - Validates against PO (3-way matching: PO line vs received qty)
   - If invoice supplied: matches PO + GRN (3-way complete)

2. Inventory side (same Postgres tx):
   - For each line: createBatchFromGRN
     - INSERT batch
     - INSERT stock_movement (in_grn) + stock_movement_batch_alloc
     - UPDATE ingredient_warehouse_balance += qty
     - UPDATE ingredient.latest_buy_price, weighted_avg_cost
   - Trigger debounced HPP recompute event (15s window)

3. Finance side (same tx):
   - postJournal(grn):
       Dr Persediaan Bahan Baku
       Dr PPN Masukan (if applicable)
            Cr Hutang Usaha (if NET terms)
            Cr Bank/Cash (if COD)
   - If supplier has open AP, create AP entry; else mark paid.

4. Outbox events:
   - inventory.batch.created
   - inventory.hpp.invalidated (for affected products)
   - finance.journal.posted
   - procurement.po.fulfilled (if PO complete)
```

### 10.3 Refund of a Sale

```
1. POST /v2/transactions/{id}/refund with { items: [{txn_item_id, qty, return_to_stock}], reason, approved_by }
2. Verify supervisor PIN (approved_by must have refund permission).
3. Inside tx:
   a. INSERT refund + refund_items
   b. UPDATE transaction.status:
      - if full: 'refunded'
      - if partial: 'partial_refunded'
   c. For items with return_to_stock=true:
      - Reverse the FEFO allocation: produce in_return_customer movements
      - This re-adds qty to the most-recent depleted batch (prefer same batch as original sale via stock_movement_batch_alloc lookup)
      - Updates ingredient_warehouse_balance
   d. Determine refund payment leg:
      - If refunded_payment_id specified: target that payment's method
      - Else: refund proportionally to original payments
      - Update payment.status='refunded' or create new outbound payment record
   e. postJournal(refund):
      - Dr Refund Penjualan + Dr PPN Keluaran (reduce)
      - Cr Cash/Bank/Clearing
   f. If return_to_stock: postJournal(cogs_reverse):
      - Dr Persediaan Bahan Baku
      - Cr HPP
4. Outbox: pos.transaction.refunded, inventory.stock.returned, finance.journal.posted.
5. Receipt printed for refund.
```

### 10.4 Stock Opname → Adjustment → Finance

```
1. POST /v2/opname/sessions (open) → snapshot qty_system per (ingredient, warehouse)
2. (Field counters submit counts via mobile)
3. POST /v2/opname/sessions/{id}/review → variance computed per line
4. Supervisor reviews; per line: accept | reject | investigate
5. POST /v2/opname/sessions/{id}/commit → for each accepted line with non-zero variance:
   a. INSERT stock_movement (adj_plus or adj_minus)
   b. INSERT stock_movement_batch_alloc (against most-recent batch by default)
   c. UPDATE ingredient_warehouse_balance
   d. Compute variance_value = variance * weighted_avg_cost
   e. Sum variance_value across all lines → total_variance_value on session
6. postJournal(opname):
   - If net loss: Dr Kerugian Stok / Waste; Cr Persediaan Bahan Baku
   - If net gain: Dr Persediaan Bahan Baku; Cr Pendapatan Lain (or Surplus Stok)
7. Outbox: inventory.opname.committed, finance.journal.posted.
```

### 10.5 Variant Sold-Out Propagation (Master → POS)

```
1. POST /v2/products/{id}/sold-out (KASIR or SUPERVISOR can hit this)
2. UPDATE product_outlet_availability.is_soldout = true
3. Outbox: master.product.availability.changed
4. Web (Next.js) consumes via WebSocket → updates POS UI on all devices in the outlet
5. Offline devices pick up on next sync via /sync/changes
6. KDS does not need to know (it only sees fired tickets).
```

### 10.6 Period Close (Finance) Side Effects

```
1. POST /v2/periods/{id}/close
2. Verify gating conditions (§9.7).
3. Generate closing journal (revenue/expense → equity).
4. Update fiscal_period.status = 'closed'.
5. Snapshot pre-close P&L and balance.
6. Trigger:
   - tax_period auto-creation for next month if not exists
   - asset_depreciation auto-post for next month (cron picks up)
7. Outbox: finance.period.closed.
8. AI worker: generate "Daily War Report" pivots reset for new period.
```

---

## 11. Implementation Sprint Plan

This maps to PRD §25 (Phase 0–6). The drill-down engines are the **Phase 0 + Phase 1 + early Phase 2** scope. Sprints are 2 weeks. The plan assumes a team of 3 backend, 2 frontend, 1 mobile, 1 ops/devops.

### Phase 0 — Foundation (Sprints 1–2, Weeks 1–4)

| Sprint | Theme | Deliverables |
|---|---|---|
| 1 | Infra + skeleton | Terraform for Cloud SQL HA, Cloud Run (api + 1 worker), Pub/Sub topics, GCS buckets, Artifact Registry, Cloud Build pipeline, Cloud Armor. Monorepo bootstrap with Turbo + pnpm. Drizzle scaffolding. Self-hosted email+password auth (HS256 JWT). The `kasiros_app` Postgres role with RLS-only access. CI runs lint + type + unit. Smoke test: register tenant → log in → ping /me. |
| 2 | Cross-cutting plumbing | Audit log with hash chain (insert trigger). Idempotency middleware. Outbox + relay. Rate limiting. Observability (OpenTelemetry, structured logs). Error model + i18n strings. Money utilities and CI rule. ULID id generator. Permission matrix infrastructure. Contract tests for every middleware. |

### Phase 1 — POS Core MVP (Sprints 3–6, Weeks 5–12)

| Sprint | Theme | Deliverables |
|---|---|---|
| 3 | Master Barang basics | Hierarchy tables, product CRUD, simple variants (no media yet), tax_class, units, product search (FTS). Web UI for product management. |
| 4 | Inventory basics | Warehouse, ingredient, simple stock_movement (no batches yet), basic recipe (single-level), opening stock import. Web UI for inventory list + manual movement. |
| 5 | POS Core online | Outlet config, shift open/close, transaction create/items/payment/close (online only), KDS minimal (in-DB queue, no WebSocket yet), receipt PDF (basic). The full commit pipeline including auto-journal for cash sales. Finance scaffold: CoA, journal, journal_line, manual journal endpoint. |
| 6 | POS Core offline-first | IndexedDB stores, outbox, sync API, conflict resolution (stock_negative, shift_closed). Receipt-number block reservation. Service Worker. KDS WebSocket. End-to-end test: power-off mid-transaction, reconnect, sync. |

**End of Phase 1 demo scope:** A cashier can open shift, take a dine-in order with split bill and split payment, fire to KDS, print receipt, refund partially, close shift. All works offline. P&L (real-time, tiny) shows correct revenue. Inventory deducts based on recipe. Period close works end-to-end.

### Phase 2 — Intelligence Layer (Sprints 7–10, Weeks 13–20)

| Sprint | Theme | Deliverables |
|---|---|---|
| 7 | Master Barang Enterprise | Full variant generator (256-cap), media pipeline (upload + thumb + virus scan), bulk import/export (5k SKUs), digital menu PDF, scheduled and tier prices. |
| 8 | Inventory Intelligence | Batch tracking, FEFO allocator (replace simple deduction), opname workflow with variance approval, waste log, transfer between warehouses, multi-level recipes with intermediates. Reconciliation cron. |
| 9 | Finance Maturity | Real P&L, Balance Sheet, Cashflow generation. Period close. Bank reconciliation (BCA + Mandiri CSV adapters). Expense module with approval workflow. Asset register + depreciation cron. |
| 10 | Indonesian Tax | PPN engine + e-Faktur CSV export, PPh 21 calculator with PTKP and progressive brackets, BPJS rates table, payroll integration → journal. Tax calendar + deadlines. Test suite against DJP example datasets. |

### Phase 3 — Procurement, HR, Multi-Outlet, AI Phase 1 (Sprints 11–14)

(Outlined; not detailed in this doc per scope agreement.)
- Engine 4 Procurement (PO, GRN, 3-way matching, supplier scoring).
- Modul HR (master employee, attendance, full payroll).
- Multi-outlet rollup reports + transfer flows.
- AI Module C (Inventory Predictor) MVP — ai-worker scaffold, simple linear forecast.

### Phase 4–6 — AI God Mode, Moat Builder, Autonomous

(Per PRD; out of scope for this design doc.)

### CI/CD Test Strategy Per Sprint

Each sprint must add:
- Contract tests (OpenAPI snapshot tests; breaking changes fail CI).
- DB schema migration tests (forward + backward compatible per expand-contract).
- Property-based tests for money math (`fast-check`).
- Integration tests against a real Postgres in Docker (no mocks).
- E2E tests via Playwright on critical paths (POS commit, refund, period close).
- Load tests on Phase 1 exit and Phase 2 exit: 100 concurrent kasirs in 5 outlets sustaining 50 tx/min each for 30 minutes.

### Pre-Launch Hardening (After Phase 2)

- Penetration test by external firm targeting RLS bypass and IDOR.
- Tabletop disaster recovery exercise (region failure, restore from backup).
- Audit log chain verification cron + alert on drift.
- Postgres `pg_stat_statements` review; index advice from `pg_qualstats`.
- Tenant data deletion drill (right-to-erasure).

---

## 12. Open Questions and Risks

The following are items the design surfaces but does not resolve. Each requires a decision before its first dependent sprint.

### 12.1 Open Questions

1. **LAN-mode hub (PRD §18.6).** Is no-cloud LAN operation a hard launch requirement, or is "cloud with offline queue" sufficient? The hub-mode adds 4–6 weeks to Phase 1 if mandatory.
2. **e-Faktur upload automation.** DJP currently requires a manual upload via desktop app. Should we keep the manual export-then-upload flow, or invest in automation via the e-Faktur Host-to-Host (H2H) API (requires PKP H2H certification, ~3-month process)?
3. **Multi-tenant LLM data boundary (PRD §11.4).** The "private AI per merchant" implies fine-tuned models or per-tenant RAG indexes. If fine-tuned: which base model, how is training data isolated? If RAG: what embedding store (Vertex Matching Engine vs Supabase pgvector — PRD says the latter; Vertex is more mature for production)? Decision affects ai-worker design.
4. **Receipt number gap policy.** Pre-allocated blocks may leave gaps if a device dies. Indonesian DJP officials sometimes scrutinize gaps. Do we (a) accept gaps with audit annotation, (b) block-and-recycle at end-of-day, or (c) require online-only for receipt numbering (compromising offline-first)? Recommend (a) with monitoring.
5. **Customer NPWP capture for B2B sales.** The PRD does not specify when NPWP is collected at POS. Without it, output e-Faktur cannot be generated. Need a UX flow for "this is a corporate/PKP customer" branching at the POS.
6. **PPh 21 final-employment recalculation.** When an employee resigns mid-year, PPh 21 is recomputed against actual YTD income. Is the payroll module responsible for this, or does it require finance-team intervention? Affects HR scope.
7. **Service charge tax treatment.** Some jurisdictions/restaurants exclude service charge from PPN base. Need merchant-configurable toggle.
8. **Inventory transfers between tenants?** Typically no, but franchise networks sometimes share central commissary. Out of scope for v1; design space-allocated.
9. **Backup tenant-key boundaries (PRD §19).** Tenant backup ZIPs include only their own data. The cross-tenant `kasiros-backup-master` bucket (if any) needs CMEK-per-tenant if enterprise customers demand it. Decision deferred to enterprise customer signing.
10. **Multi-currency for foreign-currency POS sales** (USD at touristy outlets). The PRD lists this as in-scope (§3.3.2). The design supports it via `currency` and `fx_rate` columns, but the FX rate source (manual vs API) and the timing of FX gain/loss recognition need confirmation.

### 12.2 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| RLS misconfiguration leaks tenant data | Medium | Catastrophic | Mandatory `FORCE ROW LEVEL SECURITY` + cross-tenant tests in CI + quarterly penetration test |
| Offline sync conflict floods supervisor queue | High in early adopters | Operational frustration | Aggressive observability on conflict types; optimize most common conflicts (stock_negative) for auto-resolution where safe |
| POS commit p95 violates SLA under load | Medium | User-visible | Load test at end of Phase 1; dedicated benchmark on FEFO query; index review |
| Drizzle ecosystem matures slower than Prisma | Medium | Slows future devs | Wrap common patterns in `packages/db`; team training in onboarding; abstraction is thin enough to swap if forced |
| Postgres hot row contention on `receipt_counter` | Medium | POS slowdown | Per-day, per-outlet counter (not global); pre-allocation blocks for offline; monitor wait events |
| WAL size grows fast under high write load | Medium | DB instance pressure | Cloud SQL backup + WAL retention configured; hot standby replica absorbs read load |
| Tax law change (PPh, PPN, BPJS) breaks existing logic | Certain (1–2/yr) | Compliance | Effective-dated rate tables; tax functions are unit-tested against published DJP examples; release cadence monthly to absorb changes |
| GCS lifecycle policy too aggressive deletes business-critical media | Low | Data loss | 30-day soft-delete window before lifecycle delete; weekly verification job |
| Vendor lock-in to Google Cloud | Accepted | Strategic | Use Cloud SQL Postgres (portable); avoid proprietary services where alternatives exist; document migration path in runbook |
| Single Fastify monolith outgrows scaling envelope | Low pre-Phase 4 | Performance | Module boundaries enforced from day one; extraction is a 2-sprint exercise per module if needed |

---

## 13. Appendix

### 13.1 Decision Log

| # | Decision | Rationale | Reviewed |
|---|---|---|---|
| ADR-001 | Modular Monolith over Microservices | Team size and distributed-tx complexity | This doc |
| ADR-002 | Drizzle over Prisma | Native RLS, hot-path performance, schema scale | This doc |
| ADR-003 | ULID over UUID v4 for primary keys | Index locality on high-volume tables | This doc |
| ADR-004 | `numeric(18,4)` everywhere for money | Avoid float drift; 4 decimals for line-item math | This doc |
| ADR-005 | Pre-materialize variants (cap 256) | POS hot path requires O(1) variant lookup | This doc |
| ADR-006 | Append-only journal with reversing entries | Audit-friendly; matches PSAK | This doc |
| ADR-007 | RLS at DB layer as authoritative isolation | Defense in depth for multi-tenancy | This doc |
| ADR-008 | Outbox pattern for cross-component eventing | At-least-once delivery without dual-write race | This doc |
| ADR-009 | Idempotency-Key header required on mutating endpoints | Offline replay safety | This doc |

### 13.2 Glossary

(Adopt PRD §27 plus the following.)

| Term | Definition |
|---|---|
| Hot path | Code path executed during POS commit; latency-budget constrained. |
| Outbox pattern | Storing outbound events in the same DB transaction as the domain write, then asynchronously publishing them to a message bus. |
| Expand-contract migration | Schema change strategy: add nullable column, backfill, switch reads, switch writes, drop old. Allows zero-downtime deploys. |
| FEFO | First Expired, First Out — inventory issuance order. |
| ULID | Universally Unique Lexicographically Sortable Identifier. |
| RLS | Postgres Row-Level Security. |
| WAC | Weighted Average Cost — inventory valuation method we use for COGS. |
| Bumper | KDS verb: marking a ticket complete and pushing it off the screen. |

### 13.3 Per-Engine Reading Order

If onboarding a new engineer, the recommended read order is:

1. §1 (stack), §2 (RLS), §3 (repo), §4 (cross-cutting) — orientation.
2. §6.1–§6.4 (POS domain + state machines) — "what is a transaction here?"
3. §10.1 (POS commit flow) — "how does a sale touch every engine?"
4. §8.1–§8.5 (Inventory domain + FEFO) — the second pillar.
5. §9.1–§9.6 (Finance domain + auto-journal recipes) — the third pillar.
6. §7 (Master Barang) — the catalog supporting everything.
7. §11 (sprint plan) — what to build first.
8. §12 (open questions) — what is still unresolved.

---

*End of v0.1. This document is a living blueprint. Changes via PR with the `arch:` prefix; ADR added for any decision in §1 or new cross-cutting concern.*
