# KasirOS — Plug-and-Play Engine Architecture

**Purpose.** Before we start per-engine work (Sprint 3 onwards), settle the cross-cutting architecture that makes the engines (a) sellable separately as SaaS bundles and (b) implementable without coupling that locks future microservice extraction.

**This document is investigation, not implementation.** Each section ends with an **Action** list — concrete tickets we'd add to [SPRINT_PLAN.md](SPRINT_PLAN.md) before Sprint 3. Open architectural questions are flagged with `🟡 DECISION NEEDED`.

---

## 1. Engine inventory (PRD §3 – §14)

| # | Engine | PRD § | Phase target | Standalone? | Hard prerequisites |
|---|---|---|---|---|---|
| 1 | **POS Core** | §3 | Phase 1 | No | Master, Inventory, Finance |
| 2 | **Inventory Intelligence** | §4 | Phase 1–2 | Mostly (manual mode) | Master |
| 3 | **Master Barang Enterprise** | §5 | Phase 1–2 | **Yes** | — |
| 4 | **Procurement** | §6 | Phase 3 | No | Master, Inventory, Finance |
| 5 | **CRM + Sales** | §7 | Phase 2 | Partial (loyalty needs POS) | POS optional |
| 6 | **Finance + Tax** | §8 | Phase 1–2 | **Yes** (manual journals only) | — |
| 7 | **Executive Dashboard** | §9 | Phase 4 | Read-only across others | All others |
| 8 | **Defense / Anti-Fraud** | §10 | Phase 4 | Cross-cuts | Audit log + outbox |
| 9 | **Knowledge Lock** | §11 | Phase 4 | **Yes** | — |
| 10 | **Integration Hub** | §14 | Phase 5 | **Yes** (exposes APIs) | All sources of data it integrates |
| — | **HR / Payroll** | §12 | Phase 3 | Partial | Finance for journal posting |
| — | **Supplier Management** | §13 | Phase 3 | Within Procurement | Procurement |
| — | **AI Modules A–I** | §15 | Phase 4–6 | Workers consuming events | Outbox / Pub-Sub |

### Dependency graph (read top-to-bottom)

```
                    Master Barang  ◀─────────── (foundational)
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
   Inventory          Pricing /       CRM (loyalty
   (recipes,          Promo            on top of
   batches)           (Phase 2)        POS sales)
        │                │
        ▼                ▼
       POS  ────────▶  Finance  ◀──── HR / Payroll
        │                ▲
        ▼                │
   Procurement  ─────────┘
        │
        ▼
   Supplier Mgmt

   ─── side-cars (consume events from above) ───
   Defense (Anti-Fraud)
   Executive (Dashboard)
   Integration Hub
   AI Modules A–I
   Knowledge Lock
```

**Implication for SaaS bundling.** Three engines (Master, Finance, Knowledge Lock) can ship completely standalone. The rest fall in a clear "POS/Inventory/Procurement" cluster because they share the commit pipeline. CRM, Executive, Defense, AI, Integration are side-cars that subscribe to events — they degrade gracefully if a producer engine is disabled.

---

## 2. What "plug-and-play SaaS" actually means here

PRD §26 rule #2 says "every feature must have monetization logic," which forces engine-level entitlement. Three concrete things we need:

1. **Per-tenant engine entitlement.** Tenant A pays for *Starter (POS + Master)*, tenant B pays for *Pro (+ Inventory + Finance + CRM)*. The api must enforce this; the UI must hide what's not entitled.
2. **Engine independence.** Disabling Engine X cannot break Engine Y. A "POS-only" tenant works without Inventory recipes, without Finance auto-journal, without CRM loyalty — degraded but functional.
3. **Engine extractability.** Each engine should be liftable into its own Cloud Run service later (TD §3) without changing how other engines call it. That means **no direct cross-engine function calls** — engines communicate through **events** (already done via outbox) or through **versioned API contracts**.

### Sub-questions this raises

- 🟡 **DECISION NEEDED — Bundling model.** Do we sell engines à la carte (any combination) or in fixed tiers (Starter / Pro / Enterprise)? PRD §25 implies tiered phases but doesn't specify SKUs. **Recommendation**: tiered tiers for the public price book, but the entitlement *model* in DB should be per-engine grants — tiers are just a UI sugar over a set of grants. Lets enterprise contracts customize.
- 🟡 **DECISION NEEDED — Trial/grace behavior.** When an engine is disabled (downgrade, churn), does data stay readable? Is there a 30-day grace? Affects RLS policies and whether the engine's UI section becomes read-only or invisible.
- 🟡 **DECISION NEEDED — Engine versioning.** Can different tenants run different versions of an engine? **Recommendation**: no. Single deployed version, expand-contract migrations only (TD §5.1). Per-tenant variation lives in feature flags and config tables, never in code branches.

---

## 3. Architectural gaps before per-engine work

What we have today ([README.md](README.md)) is the **request-scope foundation**: per-request tx + RLS, JWT identity, idempotency, audit, outbox, permissions, error model, rate limiting. None of this is engine-aware. The gaps below are what must land before we start writing Engine 3 (Master Barang) code, otherwise we'll repeat the same plumbing five times.

### Gap A — Engine entitlement model

**Today.** Any authed user can hit any endpoint they have role-permission for. There's no concept of "this tenant has bought POS but not Inventory."

**What we need.**

```
tenant_subscription          (one per tenant)
  tenant_id PK
  plan_id        text   -- 'starter' | 'pro' | 'enterprise' | 'custom'
  status         text   -- 'trial' | 'active' | 'past_due' | 'canceled'
  trial_ends_at  timestamptz
  current_period_end timestamptz

tenant_engine_grant          (many per tenant)
  tenant_id   PK / FK
  engine_id   PK   -- 'pos' | 'inventory' | 'master' | 'finance' | …
  status      text -- 'active' | 'grace' | 'disabled'
  enabled_at  timestamptz
  disabled_at timestamptz
  config      jsonb       -- engine-level toggles ('fefo_strict', 'multi_currency', …)
```

- API enforcement via a new `requireEngine('finance')` decorator, composable with `requirePermission('finance.report.read')`.
- A 403 response code: `ENGINE_NOT_ENTITLED` distinct from `FORBIDDEN` so UI can promote upgrades.
- Cache the grant set in Redis keyed by `tenant_id`, invalidated on grant change.

**Action**

- [ ] Migration: `tenant_subscription`, `tenant_engine_grant` (with RLS allowing tenant to read its own row only).
- [ ] `packages/contracts/engines.ts`: enumerate engine ids + dependencies.
- [ ] Plugin: `requireEngine(id)`, used as preHandler.
- [ ] Add `ENGINE_NOT_ENTITLED` to error codes.
- [ ] Provisioner: new tenant signup grants the engines from the chosen plan.

### Gap B — Module boundary enforcement (currently advisory)

**Today.** TD §3 says engine modules expose only `index.ts`, enforced by an ESLint `no-restricted-imports` rule. We have no ESLint config in the repo.

**What we need.**

- Root `.eslintrc.cjs` extending `@typescript-eslint/recommended`.
- `no-restricted-imports` rule blocking cross-engine deep imports:
  ```js
  patterns: [
    { group: ['@/modules/*/internal/*', '../../*/internal/*'],
      message: 'Use the engine\'s public index.ts only.' }
  ]
  ```
- Per-engine `index.ts` exports the public surface (route registrar, types, event names). Anything else lives under `internal/`.
- A `boundaries`-style ruleset (e.g., `eslint-plugin-boundaries`) to also block `pos → inventory` direct imports. Cross-engine integration MUST be either:
  - via a domain event (outbox), or
  - via a shared contract in `packages/contracts`, or
  - via an explicit "integration adapter" inside the calling engine that reads through a versioned interface.

**Action**

- [ ] Add ESLint config + plugins
- [ ] Refactor `apps/api/src/modules/products.ts` → `apps/api/src/modules/master/{index.ts, routes.ts, internal/…}` as the canonical layout for the rest to copy.

### Gap C — Cross-engine integration contract

**Today.** Outbox fires `master.product.created` (untyped strings, free-form payload). No catalog, no consumer registry.

**What we need.**

- `packages/contracts/events.ts`: typed event catalog. Producer name, version, schema (Zod):
  ```ts
  export const masterProductCreated = z.object({
    schema_version: z.literal(1),
    product_id: z.string(),
    sku: z.string(),
    name: z.string(),
    base_price: z.string()
  });
  export type MasterProductCreated = z.infer<typeof masterProductCreated>;
  ```
- Producers `enqueueEvent('master.product.created', payload)` — payload type-checked against the schema.
- Consumers register subscriptions in `apps/api/src/lib/eventBus.ts`. The relay (or a future Pub/Sub consumer) routes events to subscribers.
- Schema evolution rule: add fields with `schema_version` bump; never remove. Old consumers ignore new fields.

**Action**

- [ ] Author the event catalog skeleton (POS, Inventory, Master, Finance events from TD §10).
- [ ] Type-safe `enqueueEvent` wrapper.
- [ ] Local in-process consumer registry (cloud-target: Pub/Sub topic-per-event-type).

### Gap D — User identity & multi-tenant RBAC

**Today.** `tenant.id` is JWT `tid`, role list is JWT `rol`. There's no user table — we trust the token.

This works while there's exactly one role-bearer per tenant (the OWNER who minted the test token). The minute we add `/v1/users/invite`, manage user lists, audit user changes, or scope users to outlets, we need backing tables.

**What we need.**

```
tenant_user                  -- one row per user-tenant pairing
  id                PK ULID
  tenant_id         FK
  external_id       text     -- auth_user.id (the JWT `sub` claim)
  email             text
  display_name      text
  status            text     -- 'invited' | 'active' | 'disabled'
  mfa_enrolled      bool
  invited_by        FK self
  created_at, last_login_at

tenant_user_role             -- many roles per user
  tenant_user_id    FK
  role              text     -- 'OWNER' | 'KASIR' | …
  PK (tenant_user_id, role)

tenant_user_outlet_scope     -- outlet restriction per user
  tenant_user_id    FK
  outlet_id         FK
  PK (tenant_user_id, outlet_id)
```

- Auth flow becomes: verify JWT → look up `tenant_user` by `(tenant_id, external_id)` → load roles + outlet scopes from DB → cache in Redis with short TTL.
- JWT `rol` and `out` claims become a *hint* for the UI; the **server source of truth is the DB**. This way a role revocation takes effect immediately without waiting for token expiry.
- ✅ **RESOLVED — DB-backed AuthZ.** Self-hosted `/v1/auth/login` mints the JWT (HS256, signed with `JWT_SECRET`); roles + outlet scopes are loaded from `tenant_user_role` / `tenant_user_outlet_scope` on every authed request. JWT claims `rol` / `out` exist as a hint for offline POS but are never trusted server-side after bootstrap.

**Action**

- [ ] Migration: `tenant_user`, `tenant_user_role`, `tenant_user_outlet_scope` with full RLS.
- [ ] Refactor `requirePermission` to read roles from request context loaded from DB, not from JWT.
- [ ] `POST /v1/users/invite`, `POST /v1/users/:id/roles`, `DELETE /v1/users/:id`.
- [ ] Tenant provisioner creates the bootstrap OWNER row.

### Gap E — Tenant provisioning + per-engine seed data

**Today.** `POST /v1/tenants` inserts one row. Nothing else.

**What we need.**

- A **provisioner pipeline** that runs on tenant creation and on engine enable:
  1. Insert `tenants` row.
  2. Insert `tenant_subscription` with chosen plan.
  3. For each granted engine: call its `provisioner(tenantId)` hook.
- Each engine ships its own provisioner under its public API:
  ```ts
  // apps/api/src/modules/finance/index.ts
  export const financeEngine = {
    id: 'finance',
    dependsOn: [],
    async provision(tenantId, db) {
      await seedDefaultChartOfAccounts(db, tenantId);
      await seedDefaultTaxRates(db, tenantId);
    }
  };
  ```
- Idempotent: re-running the provisioner must be a no-op.
- For local dev, this runs in-process. For production this becomes a Cloud Workflow (TD §2.3).

**Action**

- [ ] `apps/api/src/lib/engineRegistry.ts`: imports each engine module's manifest, exposes `provisionTenant(...)` + `enableEngine(...)`.
- [ ] Provisioner unit tests.

### Gap F — API namespacing & route registration discipline

**Today.** Routes live at `/v1/tenants/*` and `/v1/products/*`. No engine prefix. Adding Inventory + Finance + CRM at the same level means we lose the "which engine owns this path" signal.

**What we need.**

- Convention: `/v1/<engine>/<resource>`:
  - `/v1/master/products`, `/v1/master/categories`, `/v1/master/units`
  - `/v1/inventory/movements`, `/v1/inventory/recipes`
  - `/v1/finance/journals`, `/v1/finance/reports/pnl`
  - `/v1/pos/transactions`, `/v1/pos/shifts`
  - `/v1/admin/users` — cross-engine admin lives under `/admin`
- Each engine module exports a `register(fastify)` function that mounts under its prefix.
- The shell (`server.ts`/`app.ts`) only registers cross-cutting plugins and asks each enabled engine to register its routes.
- 🟡 **DECISION NEEDED — Migration path for existing routes.** `/v1/tenants/*` should arguably become `/v1/admin/tenants/*` (it's a platform/admin operation) and `/v1/products/*` should become `/v1/master/products/*`. **Recommendation**: do this rename now, while there's only one consumer (the smoke test). Cheap to redirect old paths via Fastify middleware if anyone hits them.

**Action**

- [ ] Settle the path convention in this doc.
- [ ] Refactor existing routes under the new prefixes.
- [ ] Update [scripts/smoke.mjs](scripts/smoke.mjs) and [test/](apps/api/test/) accordingly.

### Gap G — Engine config (per-tenant settings)

**Today.** No place to store "outlet rounding rule = 100 IDR", "FEFO strict = false", "PPN rate override = 11%".

**What we need.**

```
tenant_engine_config
  tenant_id   FK
  engine_id   text
  key         text
  value       jsonb
  updated_at  timestamptz
  updated_by  FK tenant_user.id
  PK (tenant_id, engine_id, key)
```

- Each engine declares a typed config schema (Zod) in its `index.ts`. The api validates writes against it.
- Read path: `getConfig(tenantId, 'finance', 'pnt_rate', defaultValue)` — cached.
- The audit-log entry on config change uses `action = '<engine>.config.update'`.

**Action**

- [ ] Migration + RLS + `requirePermission('<engine>.config.write')`.

### Gap H — Engine manifest / capability publishing

**Today.** No way for the UI to ask "what engines are enabled for this tenant and what features do they expose?"

**What we need.**

- `GET /v1/me/capabilities` returns:
  ```json
  {
    "tenant_id": "T_…",
    "user_id": "U_…",
    "roles": ["OWNER"],
    "outlets": ["OUT_…"],
    "engines": [
      { "id": "master",  "version": "1.0.0", "status": "active",
        "permissions": ["master.product.read", "master.product.write"] },
      { "id": "finance", "version": "1.0.0", "status": "grace",
        "permissions": ["finance.report.read"] }
    ]
  }
  ```
- The Next.js shell hits this on app load, conditionally renders nav items, gates routes.
- Mobile uses the same.

**Action**

- [ ] Add `engineRegistry.manifestFor(tenantId, userId)` and the `/v1/me/capabilities` route.

### Gap I — Frontend shell architecture (UI plug-and-play)

**Today.** Empty Next.js placeholder.

**What we need (for Sprint 3 to make sense).**

- A single `apps/web` shell that loads engine UIs lazily based on capabilities.
- Convention: each engine's UI lives under `apps/web/app/(engines)/<engine>/`.
- The sidebar reads `/v1/me/capabilities` and renders only entitled engines.
- Disabled engines: hidden in sidebar, deep links to them return a "not entitled" page with upgrade CTA.
- Shared UI primitives in `packages/ui` (shadcn) — avoid duplicating components per engine.

**Action**

- [ ] Set up `packages/ui` (shadcn config).
- [ ] Build the shell: layout, sidebar, capability-aware nav, "engine not entitled" page.
- [ ] Document the per-engine route convention.

### Gap J — Platform / superadmin surface

**Today.** No superadmin. We've used `postgres` for migrations and `kasiros_analytics` for the relay. No application-level platform admin UI.

**What we need.**

- A separate api surface (or a separate Fastify instance) for KasirOS staff:
  - List all tenants, edit subscriptions, enable/disable engines, impersonate (with audit), refund credits.
  - Lives under `/admin/*` with a separate auth path (Google IAM SSO) — not the tenant JWT.
- Connects as `kasiros_platform` role (BYPASSRLS, audited).
- Defer until we have paying customers; document the surface now to avoid encoding "tenant" assumptions everywhere.

**Action**

- [ ] Add a stub plan: separate Fastify app under `apps/admin-api` that we don't run yet. Document the auth and role model.

### Gap K — Outbox relay extractability

**Today.** Relay runs in the `api` process, polls Postgres directly with `kasiros_analytics`.

**What we need.** Already documented in [README.md](README.md): the relay must be liftable into a worker. **Action**: when we enable Pub/Sub, move it. Until then, no change.

### Gap L — Observability per-engine

**Today.** Pino logs include `tenant_id` + `actor_id`. No engine label.

**What we need.**

- Add `engine_id` to log lines via the route's `register` context.
- Per-engine metrics namespacing: `kasiros.master.product.created.count`, `kasiros.pos.transaction.commit.duration_ms`, etc.
- 🟡 **DECISION NEEDED — Single OTel exporter or per-engine?** **Recommendation**: single exporter, attribute filtering. Keeps deployments simple.

**Action**

- [ ] Pino child logger with `engine_id` injected when route registered.

### Gap M — Testing strategy update

**Today.** 11 contract tests, all in `apps/api/test/`. No engine-scoped suites.

**What we need.**

- Each engine ships its own `*/test/*.test.ts` colocated with the engine module.
- Cross-engine integration tests live separately under `apps/api/test/cross-engine/` — they exercise the outbox/relay path (POS commit emits event → Inventory consumer decrements stock).
- Add **engine-disabled tests**: with `tenant_engine_grant` missing for inventory, POS commit must succeed with degraded behavior (no stock check), not 500.

**Action**

- [ ] Reorganize tests as engines land.
- [ ] Add `disabledEngines: ['inventory']` test fixture helper.

---

## 4. Engines that DO need cross-engine wiring

Mostly to size the architectural cost honestly:

| Cross-engine flow | Producer | Consumer(s) | Mechanism (TD §10) |
|---|---|---|---|
| POS commit → stock deducted | POS | Inventory | **Same Postgres tx** (synchronous) |
| POS commit → journal posted | POS | Finance | **Same Postgres tx** |
| Goods Receipt → stock + AP | Procurement | Inventory + Finance | **Same Postgres tx** |
| Refund → stock returned + reversing journal | POS | Inventory + Finance | **Same Postgres tx** |
| Period close → AI report regen | Finance | AI worker | **Async via outbox** |
| Variant sold-out | Master | POS clients | **Async via outbox + WebSocket** |
| Sale → loyalty points | POS | CRM | **Async via outbox** |
| Anything → audit | All | Defense (anti-fraud worker) | **Async via outbox** |

**Implication.** Engines that participate in the same Postgres tx can't be in different services *yet*. POS, Inventory, Finance must stay co-located in the api binary until we decide to redesign the commit pipeline as a saga (don't, per TD §1.1). Engines that integrate via outbox (CRM, Defense, AI, Executive, Knowledge Lock) **can** be lifted to separate services any time — they only need the event contract.

So the realistic SaaS deployment unit is:
- **`api`** — POS + Inventory + Master + Finance + Procurement + HR (everything that participates in the commit transaction)
- **`workers/*`** — separate Cloud Run services per AI module / pdf / import / Defense
- **`event-relay`** — separate Cloud Run worker
- **`web`** — Next.js shell loading engine UIs

A merchant who only buys "POS Starter" still runs the same `api` binary; their `tenant_engine_grant` set just denies access to Inventory/Finance/etc routes. There is no "POS-only deployment".

---

## 5. Recommended sequencing (before Sprint 3 starts)

Tight, ordered backlog. Each item should land before per-engine work because every engine will use them.

### Must-do (blocks Sprint 3)

1. **Engine registry + manifest** (Gap E, H) — the abstraction every engine module hangs off.
2. **Module boundary enforcement** (Gap B) — set the file layout convention before duplicating it 5×.
3. **API namespacing + route registration discipline** (Gap F) — settle `/v1/<engine>/<resource>` and refactor existing routes.
4. **Engine entitlement model + `requireEngine` decorator** (Gap A) — without this, "SaaS plug-and-play" is just a slogan.
5. **Typed event catalog** (Gap C) — formalize the cross-engine contract before POS+Inventory+Finance start firing events.
6. **User management foundation** (Gap D) — `tenant_user` + role/outlet scope tables; `requirePermission` reads from DB.

### Strongly recommended before Sprint 4

7. **Engine config table** (Gap G).
8. **Capabilities endpoint** (Gap H) wired to the new Next.js shell (Gap I).
9. **Engine-disabled tests fixture** (Gap M).

### Defer

- Platform admin surface (Gap J) — no paying tenants yet.
- OTel per-engine attribution (Gap L) — wire OTel as a whole first.
- Relay extraction (Gap K) — already documented; cloud-migration item.

### Estimated effort

- Items 1–6: ~1 sprint (10 working days) for one engineer working full-time on architecture, no engine code.
- Items 7–9: ~3–5 days, can interleave with Sprint 3 if needed.

This is significant but unavoidable. Skipping items 1–6 means rewriting POS / Inventory / Finance once per engine when each rediscovers the missing pattern.

---

## 6. Open architectural decisions (consolidated)

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| D1 | Bundling: tiers vs à la carte? | DB grants per-engine; tiers are UI sugar | Gap A |
| D2 | Trial/grace data behavior on downgrade | 30-day read-only grace, then archive | Gap A |
| D3 | Engine versioning per tenant? | No — single deployed version | All |
| D4 | JWT-only vs DB-backed AuthZ | DB-backed; JWT carries hints only | Gap D |
| D5 | Rename existing routes to `/v1/<engine>/…`? | Yes, do it now while smoke is sole consumer | Gap F |
| D6 | OTel single vs per-engine exporter | Single | Gap L |
| D7 | LAN-mode hub (PRD §18.6, blocking Sprint 6) | Defer; cloud + offline queue is enough for v1 | Phase 1 Sprint 6 |
| D8 | e-Faktur H2H vs manual upload | Manual export until we know revenue justifies the H2H cert process | Phase 2 Sprint 10 |
| D9 | Multi-tenant LLM data boundary | RAG with per-tenant pgvector index; no fine-tuning until Phase 6 | Phase 4+ AI work |

---

## 7. Where the existing foundation already fits

Sanity check that we're not throwing things away:

| Existing | Still useful as-is? |
|---|---|
| Per-request transaction + RLS | ✅ unchanged — applies to every engine |
| JWT auth (HS256, self-hosted) | ✅ unchanged — `/v1/auth/*` owns signup/login/reset |
| Tenant plugin (JWT-only) | ✅ unchanged |
| Idempotency middleware | ✅ unchanged |
| Audit log (hash-chained) | ✅ unchanged — every engine writes via `recordAudit` |
| Outbox + relay | ✅ unchanged — typed event catalog (Gap C) layers on top |
| Permission matrix | 🟡 expand to engine-aware codes (`master.*`, `pos.*`, …) and read roles from DB (Gap D) |
| Error model | ✅ add `ENGINE_NOT_ENTITLED` |
| Rate limiting | ✅ unchanged — class-per-engine config later |
| `packages/ids`, `packages/money` | ✅ shared utilities — every engine consumes |
| Vitest setup | ✅ extends to per-engine tests |

**Net.** Gaps A–M are additive. Nothing already shipped is wrong; we just haven't built the SaaS-product layer yet.

---

## 8. Proposed `packages/` layout after this work

```
packages/
├── contracts/        ← errors, permissions, engines, events (typed catalog)
├── db/               ← Drizzle schemas + migrations (split per engine)
│   └── src/schema/{tenant,master,inventory,pos,finance,…}.ts
├── ids/              ← (done)
├── money/            ← (done)
├── ui/               ← shadcn components, shared by web + future admin
└── sdk/              ← generated TS client from OpenAPI (TD §1.3) — for web + mobile
```

```
apps/api/src/modules/
├── master/
│   ├── index.ts          ← engine manifest: { id, dependsOn, register, provision }
│   ├── routes.ts         ← /v1/master/* registered here
│   ├── events.ts         ← typed events this engine emits
│   └── internal/         ← anything not exported via index.ts
├── inventory/
├── pos/
├── finance/
├── procurement/
├── crm/
├── hr/
└── admin/                ← cross-engine admin: /v1/admin/users, /v1/admin/subscriptions
```

---

## 9. Locked decisions

These were settled when this doc was reviewed; they're load-bearing for the schemas in §3.

- **D1 — Bundling.** DB grants per-engine. Tiers (Starter / Pro / Enterprise) are presets in the price book that map to grant bundles, never schema constraints. Enterprise contracts can customize without code changes.
- **D3 — Engine versioning.** Single deployed version per engine. Per-tenant variation lives in `tenant_engine_config`, never in code branches. Schema changes follow expand-contract.
- **D4 — AuthZ.** DB-backed; JWT is a hint. Server reads `tenant_user_role` + `tenant_user_outlet_scope` on every authed request (Redis-cached). JWT continues to carry roles for offline POS, but the server validates against DB. Role revocation is immediate.
- **D5 — Routes.** Rename to `/v1/<engine>/<resource>` now (`/v1/products` → `/v1/master/products`, `/v1/tenants` → `/v1/admin/tenants`). One consumer (smoke test); cheap to do today.

Sequencing: gaps **A – F** land as **Sprint 2.5** before any engine sprint starts. **G, H, M** are recommended in the same sprint but acceptable to interleave with Sprint 3.

Still open (deferable): D2 (downgrade grace policy), D6 (single OTel exporter — only matters when OTel lands), D7 (LAN-mode hub — Phase 1 Sprint 6), D8 (e-Faktur H2H — Phase 2), D9 (LLM data boundary — Phase 4+).

The matching ticket list is in [SPRINT_PLAN.md → Sprint 2.5](SPRINT_PLAN.md).
