# KasirOS Sprint Plan

Tracking checklist for everything in [TECHNICAL_DESIGN.md §11](TECHNICAL_DESIGN.md), broken into atomic tasks. Update as tasks land. The current snapshot is end-of-Sprint-2 (cross-cutting plumbing); see [README.md](README.md) for what runs.

**Status legend**

- `[x]` done and verified
- `[~]` partial — note what's missing
- `[ ]` pending
- `[—]` deliberately deferred to the cloud-migration pass (see swap-point column in [README.md](README.md))

Sprints are 2 weeks. Phases follow PRD §25 / Technical Design §11. Section references like *(§4.2)* point into [TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md).

---

## Phase 0 — Foundation (Sprints 1–2, Weeks 1–4)

### Sprint 1 — Infra + skeleton

**Local-first scope**

- [x] Monorepo bootstrap with pnpm workspaces — Turbo deferred until builds get slow; pnpm workspace covers it for now
- [x] Drizzle scaffolding — schemas in [packages/db/src/schema/](packages/db/src/schema/), hand-authored SQL migrations in [packages/db/migrations/](packages/db/migrations/)
- [x] Migration runner with checksum tracking ([packages/db/src/migrate.ts](packages/db/src/migrate.ts), `_kasiros_migrations` table)
- [x] Docker compose dev stack: db (5433) + redis (6380) + migrate (one-shot) + api (4000) + web (3001), with `pg_isready` healthcheck and `service_completed_successfully` ordering
- [x] `kasiros_app` Postgres role (NOSUPERUSER, NOBYPASSRLS) + `kasiros_analytics` (BYPASSRLS) — *(§2.1, §2.2)*
- [x] RLS `ENABLE + FORCE` on every tenant table + `tenant_isolation` policies keyed on `current_setting('app.tenant_id', true)`
- [x] JWT auth plugin (HS256, self-hosted) — *(§4.1)*
- [x] Tenant plugin: `tenantId` from JWT `tid` only, never headers — *(§2.4 "tenant header bug")*
- [x] Per-request transaction with `set_config('app.tenant_id', tid, true)`
- [x] Smoke test: `register tenant → list → create product → cross-tenant isolation` ([/tmp/kasir-smoke.mjs](/tmp/kasir-smoke.mjs))

**Cloud / infra (deferred until production)**

- [—] Terraform for Cloud SQL HA — swap: point `DATABASE_URL` at managed Postgres
- [—] Cloud Run service definition (api + worker) — swap: containers already build; need IaC + service config
- [—] Pub/Sub topics — swap: `PubSubPublisher` stub in [publisher.ts](apps/api/src/lib/publisher.ts)
- [—] GCS buckets (`kasiros-media-{tenant_id}`, `kasiros-backup-{tenant_id}`) — swap: add `lib/storage.ts` with `LocalDiskStorage` ↔ `GcsStorage`
- [—] Artifact Registry — swap: tag/push images on CI build
- [—] Cloud Build pipeline — swap: needs CI workflow YAML
- [—] Cloud Armor — swap: WAF rules attached to load balancer
- [x] Self-hosted email + password auth (scrypt PHC string, signup/login/reset/verify, HS256 JWT, per-account lockout) — see [auth/routes.ts](apps/api/src/modules/auth/routes.ts)
- [—] Tenant provisioning Cloud Workflow — *(§2.3)* — swap: model as a local script for dev, port to Workflow on prod
- [ ] **CI: lint + type-check + unit tests on every push** (local equivalent: a `pnpm check` script wired into a GitHub Actions workflow)

### Sprint 2 — Cross-cutting plumbing

- [x] Audit log table with hash chain ([0002](packages/db/migrations/0002_phase0_tables.sql), [0004 trigger](packages/db/migrations/0004_audit_hash_chain.sql)) — *(§4.2)*
- [x] `recordAudit(...)` helper that writes inside the request tx ([apps/api/src/lib/audit.ts](apps/api/src/lib/audit.ts))
- [x] Idempotency middleware with bytea `request_hash`, replay cache, hash-mismatch 409 — *(§4.3)*
- [x] Event outbox + in-process relay (`FOR UPDATE SKIP LOCKED`, swappable `Publisher`) — *(§4.4)*
- [x] Error model contract ([packages/contracts/src/errors.ts](packages/contracts/src/errors.ts)) + `fail()` helper ([apps/api/src/lib/errors.ts](apps/api/src/lib/errors.ts)) — *(§4.5)*
- [x] Permission matrix ([packages/contracts/src/permissions.ts](packages/contracts/src/permissions.ts)) + `requirePermission(...)` decorator — *(§4.1)*
- [x] **Rate limiting** — `@fastify/rate-limit` + ioredis ([rateLimit.ts](apps/api/src/plugins/rateLimit.ts)); 200 req/min default, scoped by `(tenant_id, user_id, route_class)`; per-route override via `config.rateLimit.{max,timeWindow,class}` — *(§4.7)*
- [x] **Money utilities** — [`packages/money`](packages/money/src/index.ts) with `moneyColumn(name)` Drizzle helper, `parseMoney`, `formatIdr`, `isValidMoney`; product schema migrated — *(§1.5, ADR-004)*
- [ ] **Money ESLint rule** banning `+/-` on raw numbers in `pos/finance` modules — defer until those modules exist
- [x] **ULID id generator package** — [`packages/ids`](packages/ids/src/index.ts) with `newId()` + `idColumn()` Drizzle helper; all schemas + api code switched off direct `ulid` imports — *(§1.4, ADR-003)*
- [ ] **i18n strings** — `id-ID` default, `en` fallback; error messages move to lookup
- [~] **Observability — Pino structured logs** — `tenant_id` + `actor_id` already injected into log child via tenant plugin; Fastify req-id is global; `trace_id` arrives with OpenTelemetry below
- [—] **Observability — OpenTelemetry traces & metrics** — *(§4.6)* — swap: `@opentelemetry/auto-instrumentations-node` + Cloud Trace exporter, only enabled when `OTEL_EXPORTER_OTLP_ENDPOINT` set
- [x] **Contract tests for every middleware** — Vitest in [apps/api/test/](apps/api/test/), in-process via `fastify.inject()`; covers auth (4), permissions (3), idempotency (3), RLS (1) → 11 tests; `pnpm --filter api test`

---

## Sprint 2.5 — SaaS Architecture Pass

> Landed *before* Phase 1 starts. Detailed in [ARCHITECTURE.md](ARCHITECTURE.md). Locked decisions:
> - **D1** Bundling: DB grants per-engine, tiers as UI sugar.
> - **D4** AuthZ: DB-backed; JWT is a hint only.
> - **D5** Routes: rename to `/v1/<engine>/<resource>` now.
> - **D3** Engine versioning: single deployed version, expand-contract migrations only.
>
> Without this work each engine has to reinvent entitlement, provisioning, namespacing, and user-management plumbing. ~10 working days for one engineer.

### A — Engine entitlement (Gap A)

- [x] Migration [0006](packages/db/migrations/0006_subscription_engine_grants.sql): `tenant_subscription`, `tenant_engine_grant` (+ RLS)
- [x] [packages/contracts/engines.ts](packages/contracts/src/engines.ts) — `EngineId` enum + dependency graph + `PLAN_GRANTS` presets
- [x] [`requireEngine(id)`](apps/api/src/plugins/engine.ts) decorator + `enginesPlugin` loading active grants per request
- [x] Error code `ENGINE_NOT_ENTITLED` (status 403, distinct from `FORBIDDEN`)
- [ ] Redis cache for grant set, invalidated on grant change *(deferred — current per-request DB read is fine for low-tenant counts; revisit at scale)*

### B — Module boundary enforcement (Gap B)

- [x] Root [.eslintrc.cjs](.eslintrc.cjs) + `@typescript-eslint/recommended`
- [x] `@typescript-eslint/no-restricted-imports` blocking cross-engine deep imports
- [x] `eslint-plugin-boundaries` with element types per engine module
- [x] Refactored to `apps/api/src/modules/{master, admin}/{index.ts, internal/}` canonical layout

### C — Typed event catalog (Gap C)

- [x] [packages/contracts/events.ts](packages/contracts/src/events.ts) — Zod schemas + `EVENT_PRODUCERS` registry
- [x] Type-safe [`enqueueEvent`](apps/api/src/lib/events.ts) wrapper validating via Zod before insert
- [ ] In-process consumer registry on the relay *(deferred — relay still publishes raw to log; consumer routing arrives with the first cross-engine consumer in Sprint 4)*
- [x] Schema-evolution rule documented in events.ts header

### D — User management foundation (Gap D)

- [x] Migration [0007](packages/db/migrations/0007_user_management.sql): `tenant_user`, `tenant_user_role`, `tenant_user_outlet_scope` (+ RLS)
- [x] [userResolutionPlugin](apps/api/src/plugins/userResolution.ts) loads roles + outlet scopes from DB on every authed request; JWT roles are a hint only
- [x] [`requirePermission(perm, { allowBootstrap })`](apps/api/src/plugins/permissions.ts) — bootstrap path is the only escape hatch
- [x] `GET/POST /v1/admin/users`, `DELETE /v1/admin/users/:id` ([users.ts](apps/api/src/modules/admin/internal/users.ts))
- [x] Bootstrap: `POST /v1/admin/tenants` creates the first OWNER `tenant_user` row from the JWT `sub`

### E — Tenant provisioner pipeline (Gap E)

- [x] [engineRegistry.ts](apps/api/src/lib/engineRegistry.ts) — manifest imports + `provisionTenant(db, opts)` running per-engine `provision()` hooks in topo order
- [x] Master + Admin manifests ship `provision()` (no-op stubs for now; real seeds land with each engine sprint)
- [x] Idempotent (`ON CONFLICT DO UPDATE` on subscription/grants)

### F — Route namespacing rename (Gap F)

- [x] `/v1/products` → `/v1/master/products`
- [x] `/v1/tenants` → `/v1/admin/tenants`
- [x] Smoke + 6 vitest suites updated
- [x] Convention documented in [.eslintrc.cjs](.eslintrc.cjs) boundaries config

### G — Engine config (recommended this sprint, defer ok)

- [x] Migration [0008](packages/db/migrations/0008_engine_config.sql): `tenant_engine_config (tenant_id, engine_id, key, value jsonb, …)` + RLS
- [x] [`getConfig(...)` / `setConfig(...)`](apps/api/src/lib/engineConfig.ts) helpers
- [ ] Per-engine typed config schema declared in each module's `index.ts` *(deferred — engines declare their schema when they have actual config keys to validate)*

### H — Capabilities endpoint (recommended this sprint, defer ok)

- [x] `GET /v1/admin/me/capabilities` ([me.ts](apps/api/src/modules/admin/internal/me.ts)) — tenant + plan + user roles/outlets + per-engine permission list
- [x] Smoke + capabilities.test.ts cover happy path and engine-disabled path

### M — Engine-disabled test fixture (small)

- [x] [capabilities.test.ts](apps/api/test/capabilities.test.ts) verifies that disabling a grant immediately drops the engine from `/me/capabilities` AND makes its routes return 403 `ENGINE_NOT_ENTITLED`

---

## Phase 1 — POS Core MVP (Sprints 3–6, Weeks 5–12)

> **Demo at end of Phase 1**: cashier opens shift → dine-in order with split bill + split payment → fire to KDS → print receipt → partial refund → close shift. Works offline. Real-time P&L correct, inventory deducts via recipe, period close runs.

### Sprint 3 — Master Barang basics

Schema and data — *(§7.1–§7.3)*

- [x] Hierarchy: `department`, `category`, `subcategory` ([0009](packages/db/migrations/0009_master_hierarchy.sql))
- [x] `unit` table + system seeds (pcs/porsi/gelas/kg/g/l/ml) ([0010](packages/db/migrations/0010_master_units_tax.sql))
- [x] `tax_class` table (PPN 11% seeded as default per tenant)
- [x] `product` upgraded to design-spec schema with FTS `tsvector` + trigger ([0011](packages/db/migrations/0011_master_product_v2.sql))
- [x] `product_attribute_group` + `product_attribute_value` + `product_variant` + `variant_attribute_value` with deterministic `attr_signature` ([0012](packages/db/migrations/0012_master_variants.sql))
- [—] `price_tier` / scheduled pricing — deferred to Sprint 7 (Master Barang Enterprise)

API — *(§7.4 subset)*

- [x] CRUD: `/v1/master/departments`, `/v1/master/categories`, `/v1/master/subcategories`, `/v1/master/units`, `/v1/master/tax-classes`
- [x] `POST /v1/master/products` upgrade: accepts `department_id`, `category_id`, `subcategory_id`, `tax_class_id`, `default_unit_id`, `barcode`, `description`, `tags` (FK-validated; sensible defaults from seeds)
- [x] `PATCH /v1/master/products/:id` (name, base_price, status, tags, category, tax_class)
- [x] `DELETE /v1/master/products/:id` (soft via `deleted_at`)
- [x] `GET /v1/master/products?q=…&department_id=&category_id=&status=` — Postgres FTS via `websearch_to_tsquery` + `ts_rank` ordering
- [x] `POST /v1/master/products/:id/attribute-groups` + values (creates groups + values in one call)
- [x] `POST /v1/master/products/:id/variants/generate` — cartesian + 256 cap (`VARIANT_LIMIT_EXCEEDED` 422); idempotent re-run via `attr_signature`
- [x] Master engine `provision()` seeds default department / category / tax class on tenant bootstrap

UI — first real Next.js work

- [ ] Product list with FTS-backed search *(deferred — UI shell is the next focus area; current scope is API-complete)*
- [ ] Product create/edit form with variant generator preview
- [ ] Category tree view

Tests ([master.test.ts](apps/api/test/master.test.ts) — 6 tests, all green)

- [x] Provisioner seeds default dept/category/tax_class
- [x] System units exposed
- [x] FTS matches by name + SKU
- [x] Variant generator cartesians + idempotent
- [x] 256 cap enforced (17 × 17 = 289 → 422 `VARIANT_LIMIT_EXCEEDED`)
- [x] Cross-tenant isolation already covered by `rls.test.ts` (RLS policies on every new table)

### Sprint 4 — Inventory basics

Schema — *(§8.1–§8.3, partial — Sprint 8 adds batches)* ([0013](packages/db/migrations/0013_inventory_basics.sql))

- [x] `warehouse` (`outlet_id` is text only until outlet table lands in Sprint 5; FK then added expand-contract)
- [x] `ingredient` + `ingredient_category` (raw materials, distinct from `product`)
- [x] `stock_movement` append-only ledger (UPDATE/DELETE revoked from `kasiros_app`); batch tracking deferred to Sprint 8
- [x] `ingredient_warehouse_balance` materialized table (`qty_on_hand`, `qty_reserved`, computed `qty_available`)
- [x] `recipe` + `recipe_ingredient` (single-level only)
- [x] `inventory_rebuild_balance(tenant_id)` SQL function — rebuilds materialized balance from the ledger

API — *(§8.8 subset)*

- [x] `GET/POST/PATCH /v1/inventory/warehouses`
- [x] `GET/POST/PATCH/DELETE /v1/inventory/ingredients`
- [x] `POST /v1/inventory/stock-movements` (opening / adj_plus / adj_minus / in_manual / out_manual) — updates balance in same tx
- [x] `GET /v1/inventory/stock-balances?warehouse_id=&ingredient_id=`
- [x] `POST /v1/inventory/stock-balances:rebuild` (admin tool — calls reconciliation fn)
- [x] `GET/POST /v1/inventory/recipes` (with full ingredient list nested in response)
- [x] Inventory engine in registry; `pro` plan grants it; `dependsOn: ['master']`

Imports

- [—] CSV opening-stock import — defer to Sprint 7 (Master Barang Enterprise) which already has the bulk-import pipeline

UI

- [ ] Inventory list (per warehouse) with filter — deferred until Web UI sprint
- [ ] Manual stock movement form — deferred until Web UI sprint

Tests ([inventory.test.ts](apps/api/test/inventory.test.ts) — 7 tests, all green)

- [x] Entitlement: starter plan denies inventory; pro plan allows
- [x] Warehouse + ingredient CRUD
- [x] Movement → balance invariant: `1000 + 250 - 75 = 1175` confirmed
- [x] Reconciliation rebuild yields the same balance as the live ledger
- [x] Recipe creates with linked ingredient rows
- [x] Cross-tenant isolation on `stock-balances`

### Sprint 5 — POS Core (online only)

Schema — *(§6.3)*

- [x] `outlet` config — code, timezone, default_tax_rate, service_charge_pct, rounding ([0014](packages/db/migrations/0014_outlet.sql))
- [x] `shift` (open/close, cash counts, kasir) ([0015](packages/db/migrations/0015_pos_shift_transaction.sql))
- [x] `pos_transaction` + `pos_transaction_item` + `payment` (single payment per tx; split-payment to Sprint 6)
- [—] `transaction_charge` (service charge / discount lines) — defer to Sprint 9 (Finance Maturity)
- [—] `kds_ticket` — defer to Sprint 6 alongside the WebSocket
- [—] State-machine CHECK constraints — defer to Sprint 6 alongside refund/void

Schema — finance scaffold — *(§9.4 subset)*

- [x] `chart_of_account` + `fiscal_period` + `journal` + `journal_line` ([0016](packages/db/migrations/0016_finance_coa_journal.sql))
- [x] CHECK invariants: `journal.total_debit = journal.total_credit`; each `journal_line` either `debit > 0` xor `credit > 0`
- [x] Default Indonesian CoA seeded by `provisionFinanceDefaults` ([provision.ts](apps/api/src/modules/finance/internal/provision.ts)) — all 32 accounts from §9.3
- [—] Manual journal POST — defer to Sprint 9; current scope is auto-journal only

Commit pipeline — *(§6.7)*

- [x] Single-tx `:commit` flow: validate shift open, snapshot products, insert tx + items + payment, decrement stock via recipe, post auto-journal, emit outbox event, write audit ([commit.ts](apps/api/src/modules/pos/internal/commit.ts))
- [x] Cash-sale auto-journal: `Dr Cash (1-1000); Cr Sales (4-1000); Cr PPN Keluaran (2-1100)` — taxes extracted from inclusive line totals
- [x] Stock decrement only when product has an active recipe AND `warehouse_id` supplied (graceful for products without recipes)

API — *(§6.5 subset)*

- [x] `GET/POST/PATCH /v1/pos/outlets`
- [x] `POST /v1/pos/shifts:open`, `POST /v1/pos/shifts/:id:close`, `GET /v1/pos/shifts`
- [x] `POST /v1/pos/transactions:commit`
- [x] `GET /v1/finance/chart-of-accounts`, `/v1/finance/journals[/:id]`, `/v1/finance/fiscal-periods`
- [—] `POST /v1/pos/transactions/:id/refund` — Sprint 6
- [—] KDS endpoints — Sprint 6
- [—] Receipt PDF — Sprint 7 (uses pdf-worker once wired)

UI

- [ ] Cashier view (deferred until Web UI sprint)
- [ ] KDS view (deferred until Sprint 6 + Web UI)

Tests ([pos.test.ts](apps/api/test/pos.test.ts) — 8 tests, all green)

- [x] Engine entitlement: `pos` is in starter plan (allowed)
- [x] Cannot open a second shift for the same user/outlet
- [x] Commit returns balanced totals + receipt number
- [x] Rejects when payment.amount < grand_total
- [x] **Auto-journal posts a balanced entry** (debit=credit, ≥1 debit + ≥2 credit lines)
- [x] **Recipe-driven stock decrement**: `1000g − (2 × 150g) = 700g`
- [x] Receipt sequence increments serially (Sprint 6 will add pre-allocated blocks for concurrent commits)
- [x] CoA seed: `1-1000 Kas`, `4-1000 Pendapatan`, `2-1100 PPN Keluaran` all present (≥30 accounts)

### Sprint 6 — POS Core offline-first (backend)

Refund pipeline — *(§10.3)*

- [x] `refund` + `refund_item` tables (append-only, RLS) ([0017](packages/db/migrations/0017_refund.sql))
- [x] `POST /v1/pos/transactions/:id/refund` ([refund.ts](apps/api/src/modules/pos/internal/refund.ts)) — per-item qty caps, optional `return_to_stock`, reversing journal `Dr 4-1400 + Dr 2-1100; Cr 1-1000`, transaction status flips to `refunded` / `partial_refunded`
- [x] Tests: balanced reversing journal, full-vs-partial status, qty-cap rejection

KDS — *(§6.9 in-DB queue; WebSocket layered later)*

- [x] `kds_ticket` table ([0018](packages/db/migrations/0018_kds_ticket.sql))
- [x] Tickets emitted automatically per item on commit (`status='fired'`)
- [x] `GET /v1/pos/kds/tickets?outlet_id=&station_id=&status=` — defaults to pending (`fired` + `in_progress`)
- [x] `POST /v1/pos/kds/tickets/:id/transitions { to }` — `in_progress` / `ready` / `served` / `cancelled`
- [—] WebSocket push — defer (HTTP polling sufficient for Sprint 6 backend; UI sprint will add SSE/WS as needed)

Sync API — *(§6.8)*

- [x] `pos_transaction.client_id` column ([0019](packages/db/migrations/0019_pos_client_id.sql)) — device-generated ULID; server uses it as the row id so replays are PK-idempotent
- [x] `POST /v1/pos/sync/transactions { batch: [...] }` ([sync.ts](apps/api/src/modules/pos/internal/sync.ts)) — per-row results (`committed` | `replay` | `error`); errors don't abort the batch
- [x] Reusable `commitTransaction(db, tenantId, actor, ip, ua, input)` library function — same code path for online + offline-replay
- [—] `GET /v1/sync/snapshot` for new device bootstrap — defer (sensible defaults: `/v1/master/products`, `/v1/inventory/recipes` etc. already serve this purpose)

Receipt numbering — *(§6.10)*

- [—] Pre-allocated receipt-number blocks — deferred. Current per-day counter is fine for serial commits; pre-allocation matters when multiple devices commit concurrently (a known gap in Sprint 5 tests). Will land alongside the offline web client.

UI / E2E — *deferred to Web UI sprint*

- [ ] IndexedDB stores for products, recipes, open shift, queued transactions
- [ ] Service Worker / Workbox + browser-side outbox
- [ ] Power-off-mid-tx + network-partition E2E tests

Tests ([sprint6.test.ts](apps/api/test/sprint6.test.ts) — 7 tests, all green)

- [x] Refund posts a balanced reversing journal (debit = credit = refund total)
- [x] Full refund flips status; partial refund flips to `partial_refunded`
- [x] Refund qty > original line qty rejected
- [x] KDS tickets emitted per item on commit; transition to `ready` removes from default pending list
- [x] Sync batch commits + same batch re-submitted returns all `replay` with same `transaction_id`s
- [x] Per-row errors don't fail the whole batch (one valid + one `PAYMENT_INSUFFICIENT` → `committed` + `error`)

---

## Phase 2 — Intelligence Layer (Sprints 7–10, Weeks 13–20)

### Sprint 7 — Master Barang Enterprise

- [ ] Variant generator at full 256-cap with attribute matrix UI — *(§7.5)*
- [ ] Media pipeline: signed upload URLs → background `media-worker` for thumb + virus scan — *(§7.7)*; locally use a stub worker that just resizes
- [—] Cloud Storage: GCS — swap from local disk via storage interface
- [ ] Bulk import: CSV/XLSX up to 5k SKUs in a Cloud Run Job (locally: long-running api endpoint with chunking) — *(§7.8)*
- [ ] Bulk export: `GET /v1/products/export?format=csv|xlsx` — *(§7.9)*
- [ ] Digital menu PDF generator
- [ ] Scheduled prices + tier prices; `pricing_resolver()` — *(§7.6)*

### Sprint 8 — Inventory Intelligence

- [ ] `batch` table (FEFO key: `expires_at`, `received_at`); `stock_movement.batch_id` FK turned NOT NULL where applicable — *(§8.6)*
- [ ] FEFO allocator function: replace simple deduction in commit pipeline — *(§8.4)*
- [ ] Multi-level recipe (recipe → recipe via `intermediate_product`) — *(§8.5)*
- [ ] Real-time COGS for products derived from FEFO allocation — *(§8.7)*
- [ ] Opname workflow: count session → variance → supervisor approval → adjustment movement
- [ ] Waste log + reason codes
- [ ] Warehouse transfer flow (out → in pair)
- [ ] Reconciliation cron — *(§8.9)* — locally a `node` script triggered by a compose `cron` sidecar; in prod a Cloud Scheduler → Cloud Run Job

### Sprint 9 — Finance Maturity

- [ ] Real P&L generator (period-aware, drilldown to journal line) — *(§9.8)*
- [ ] Balance Sheet + Cashflow generator
- [ ] Period-close workflow with closing entries — *(§9.7)*
- [ ] Bank reconciliation: BCA + Mandiri CSV adapters → `bank_statement_line` → match to journal — *(§9.12)*
- [ ] Expense module + approval workflow
- [ ] Asset register + monthly depreciation cron — *(§9.5.6)*

### Sprint 10 — Indonesian Tax

- [ ] PPN engine + e-Faktur CSV export — *(§9.9)*
- [ ] PPh 21 calculator (PTKP, progressive brackets, BPJS deductions) — *(§9.10)*
- [ ] BPJS rates table (effective-dated)
- [ ] Payroll runner → journal entries — *(§9.5)*
- [ ] Tax calendar + deadline reminders
- [ ] Test suite against published DJP example datasets

---

## Phase 3 — Procurement, HR, Multi-outlet, AI Phase 1 (Sprints 11–14)

(High-level only; detailed per-task breakdown happens at Sprint 10 retro.)

- [ ] Engine 4 — Procurement: PO, GRN, 3-way matching, supplier scoring
- [ ] HR module: master employee, attendance, full payroll
- [ ] Multi-outlet rollup reports + cross-outlet transfer flows
- [ ] AI Module C (Inventory Predictor) MVP — `apps/ai-worker` scaffold, simple linear forecast; runs locally on a sample dataset, swap to Vertex AI when cloud-ready

---

## Phase 4–6 — out of scope for this design doc

(Per PRD: AI God Mode, Moat Builder, Autonomous. Will be planned at end of Phase 3.)

---

## CI/CD Test Strategy (every sprint must add)

- [x] **GitHub Actions CI** — [.github/workflows/ci.yml](.github/workflows/ci.yml) runs `pnpm lint`, vitest, and every smoke script on every push / PR. Postgres + Redis as services, Node 20 + pnpm 9.
- [ ] **Strict typecheck in CI** — `pnpm typecheck` runs locally but has ~30 pre-existing type errors (Drizzle `bytea` Buffer inference, Fastify route generics in `refund.ts` + `hierarchy.ts`, `posEngine` literal-type Map variance). Not regressions — they were latent before tsc ran on the project. Fix as its own ticket; once green, add a `Typecheck` step before `Lint` in CI.
- [ ] **Contract tests** — OpenAPI snapshot tests; breaking changes fail CI
- [ ] **Migration tests** — forward + backward (expand-contract) on every PR — *(§5.1)*
- [ ] **Property-based money tests** with `fast-check`
- [x] **Integration tests** against a real Postgres — vitest runs against the compose db + Redis via direct connection; CI uses GitHub Actions services
- [ ] **E2E tests** with Playwright on critical paths: POS commit, refund, period close
- [ ] **Load tests** at end of Phase 1 and Phase 2: 100 concurrent kasirs in 5 outlets sustaining 50 tx/min for 30 min — *(§11)*

---

## Pre-launch hardening (after Phase 2)

- [ ] External penetration test — RLS bypass + IDOR focus
- [ ] DR tabletop: region failure, restore from backup
- [ ] Audit-chain verification cron + alert on hash drift — *(§4.2)*; locally a `node` script, in prod commits chain hash to GCS Object Lock
- [ ] `pg_stat_statements` review + `pg_qualstats` index advice
- [ ] Tenant data deletion drill (right-to-erasure under UU PDP)

---

## Open questions blocking sprints

From [§12.1](TECHNICAL_DESIGN.md). Each must have a decision before its first dependent sprint runs.

- [ ] **Q1** LAN-mode hub: hard launch requirement or "cloud + offline queue" enough? *(blocks Sprint 6)*
- [ ] **Q2** e-Faktur upload: keep manual export, or invest in H2H API (~3-month PKP cert)? *(blocks Sprint 10)*
- [ ] **Q3** Multi-tenant LLM data boundary: fine-tune vs RAG; embedding store choice *(blocks AI Module work in Sprints 11+)*
- [ ] **Q4** Receipt-number gap policy *(decision before Sprint 6 ships offline mode)*
- [ ] **Q5** Customer NPWP capture UX at POS *(blocks B2B output e-Faktur)*
- [ ] **Q6** PPh 21 mid-year-resignation recalculation owner: payroll vs finance *(blocks HR scope in Phase 3)*
- [ ] **Q7** Service-charge tax treatment toggle *(blocks Sprint 5 outlet config UX)*
- [ ] **Q8** Inter-tenant inventory transfers (franchise commissary) — recommend leaving out of v1
- [ ] **Q9** Backup tenant-key boundaries / CMEK-per-tenant *(deferred to enterprise customer signing)*
- [ ] **Q10** Multi-currency POS: FX rate source + FX gain/loss timing *(blocks any USD outlet rollout)*

---

## Cloud-migration checklist (one-shot pass when leaving local-only)

Run this when you flip from "local dev" to "GCP staging":

- [ ] Provision Cloud SQL Postgres (asia-southeast2), apply migrations, point `DATABASE_URL`
- [ ] Provision Pub/Sub topics matching `event.type` namespaces; implement and switch to `PubSubPublisher`
- [ ] Move `startRelay(...)` from api into `apps/event-relay-worker`
- [ ] Provision GCS buckets per tenant; implement `GcsStorage`
- [ ] Rotate `JWT_SECRET` to a per-env strong random and pin it in Secret Manager (self-hosted auth already implemented; no IdP swap planned)
- [ ] Wire OpenTelemetry exporter to Cloud Trace + Cloud Monitoring
- [ ] Cloud Run service definitions (api, event-relay-worker, ai-worker, pdf-worker, import-worker, backup-worker, webhook-dispatcher)
- [ ] Cloud Build pipeline + Artifact Registry
- [ ] Cloud Armor WAF rules + IAM bindings
- [ ] Cloud Workflows for tenant provisioning (§2.3)
- [ ] Cloud Scheduler triggers for: reconciliation cron, depreciation cron, audit verification, daily backup
- [ ] Re-run smoke test against staging URL; replay [/tmp/kasir-smoke.mjs](/tmp/kasir-smoke.mjs) with `API=https://api-staging…`
