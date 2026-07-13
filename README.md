# KasirOS

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

Indonesian-market POS / inventory / finance system. Implementation tracks [TECHNICAL_DESIGN.md](./TECHNICAL_DESIGN.md).

## Layout

- `apps/api` — Fastify (ESM, `tsx watch`); engines under `src/modules/{admin,master,inventory,pos,finance}/`
- `apps/web` — Next.js 15 dashboard with the full POS / Inventory / Finance UI (login, onboarding, app shell, all engine pages)
- `packages/db` — Drizzle schemas, hand-written SQL migrations, checksum-tracked migrate runner
- `packages/contracts` — error codes, permission matrix, event catalog (Zod), engine ids, shared types

## Run locally

```bash
cp .env.example .env
docker compose up --build
```

Containers (host ports):
- `db` Postgres 16 → `5433`
- `redis` → `6380`
- `api` Fastify → `4000`
- `web` Next.js → `3001`

The `migrate` service runs once before `api` starts and applies any pending SQL files in `packages/db/migrations/`.

Smoke check:
```bash
curl http://localhost:4000/health
pnpm test                       # vitest (66) + every smoke script (14)
# or piecemeal:
pnpm test:vitest                # 66 contract tests
pnpm test:smoke                 # 14 smoke scripts that hit the live stack
```

## Seeding demo data

For a tenant with realistic numbers in every dashboard page (sales, journals,
P&L, balance sheet, PPN report, NSFP allocations, tax calendar, HR / payroll):

```bash
node scripts/seed-demo.mjs
# optional: also fire a payroll run (posts the payroll journal)
RUN_PAYROLL=1 node scripts/seed-demo.mjs
```

Prints an `email + password` at the end. Open <http://localhost:3001/login>
and sign in with those credentials — no JWT pasting required.

The seed creates a Jakarta coffee-shop tenant (Warung Kopi Senja, plan
`enterprise` so every engine is on) with:

- An `auth_user` (`demo+<stamp>@kasiros.local` / `demo-password-12345`) so the
  regular login form works
- 1 outlet · 1 warehouse · 5 ingredients · 4 menu products with recipes
- 2 goods receipts (one COD that sets WAC, one NET that populates AP + PPN Masukan)
- An open shift with 6 varied sales (cash / qris / split / discounted / ewallet
  with change / refunded) plus a cash-drawer pay-out
- A master customer with NPWP + a 100-number NSFP range — and a sale that
  consumes the first faktur number, so the e-Faktur CSV has a real
  `NOMOR_FAKTUR` row
- A tax-calendar override (SPT Tahunan PPh Badan)
- 2 employees (`K/1` and `TK/0` PTKP statuses) + an open payroll period
- A manual journal posting the month's rent

See [scripts/seed-demo.mjs](scripts/seed-demo.mjs) for the exact shape.

## Roles &amp; access

KasirOS has 6 built-in roles (`OWNER`, `ADMIN`, `SUPERVISOR`, `KASIR`, `INVENTORY`, `FINANCE`). The sidebar hides nav items the current user's roles don't unlock, and every API endpoint is gated by `requirePermission('<code>')`.

- **Full matrix + per-role workflows** → [ROLES.md](ROLES.md)
- **Source of truth** → [packages/contracts/src/permissions.ts](packages/contracts/src/permissions.ts) (catalog) and [apps/web/components/sidebar.tsx](apps/web/components/sidebar.tsx) (which permission each nav item needs)
- **What can _I_ do right now?** → `GET /v1/admin/me/capabilities` (the sidebar reads this)

## CI

Every push runs [.github/workflows/ci.yml](.github/workflows/ci.yml):

1. Boot Postgres 16 + Redis 7 as GitHub Actions services on the same ports as dev (5433, 6380)
2. `pnpm install --frozen-lockfile`
3. Run all migrations
4. `pnpm test:vitest` (43 contract tests)
5. Start `apps/api` + `apps/web` in the background, wait for both to respond
6. Run every smoke script in `scripts/`
7. On failure: dump api + web logs

Same versions and env wiring as `docker compose up --build` locally, just without the docker layer.

## What's implemented

### Platform (Phase 0–1)

- **Multi-tenancy with RLS** ([§2.1](TECHNICAL_DESIGN.md)): every tenant table has `FORCE ROW LEVEL SECURITY`; api connects as `kasiros_app` (NOSUPERUSER, NOBYPASSRLS); per-request transaction sets `app.tenant_id` via `set_config(_, _, true)`.
- **JWT-only tenant derivation** ([§2.4](TECHNICAL_DESIGN.md)): `tenantId` comes from the verified JWT `tid` claim, never from headers.
- **Idempotency** ([§4.3](TECHNICAL_DESIGN.md)): all POST/PATCH/DELETE require `Idempotency-Key`; bytea SHA-256 of method+url+body; replays return cached response; conflicting hash → 409.
- **Audit log, hash-chained** ([§4.2](TECHNICAL_DESIGN.md)): `BEFORE INSERT` trigger computes `prev_hash` (last row in tenant) and `hash := SHA-256(prev_hash || canonical(NEW))`; per-tenant advisory lock serializes inserts; UPDATE/DELETE revoked from `kasiros_app`.
- **Outbox + relay** ([§4.4](TECHNICAL_DESIGN.md)): writes go through `event_outbox` in the same tx as the domain write; in-process relay polls with `FOR UPDATE SKIP LOCKED`, publishes via `Publisher`, marks `published_at`.
- **Plug-and-play engines** ([ARCHITECTURE.md](ARCHITECTURE.md)): each engine declares a manifest; `tenant_engine_grant` rows gate routes; `requireEngine(id)` returns `ENGINE_NOT_ENTITLED` (403). Settings page can toggle engines per tenant.
- **Permission matrix** ([§4.1](TECHNICAL_DESIGN.md)): static map in `packages/contracts/permissions.ts`; `requirePermission(...)` Fastify decorator.
- **Unified error model** ([§4.5](TECHNICAL_DESIGN.md)): `{ error: { code, message, details } }`; codes in `packages/contracts/errors.ts`.

### Engines (all at the "financial-safety bar" — correct end-to-end; operational depth varies)

| Engine | Backend | UI | Status |
|---|---|---|---|
| **Master** ([§7](TECHNICAL_DESIGN.md)) | departments, categories, products, variants, units, tax-classes | /master/products | Most complete |
| **Inventory** ([§8](TECHNICAL_DESIGN.md)) | warehouses, ingredients, movements, balances, recipes, **goods receipts (WAC + purchase journal)**, **stock opname (variance → adjustment journal)** | /inventory/{balances,movements,warehouses,ingredients,recipes,goods-receipts,opname} | Sprint 4 + procurement |
| **POS** ([§6](TECHNICAL_DESIGN.md)) | outlets, shifts (open/close/**cash-movements/Z-report**), commit pipeline (atomic create+pay+close + split payment + service charge + discount), refund, **void**, KDS, sync replay, sales report | /pos terminal, /pos/transactions, /pos/shifts (incl. detail page) | Kiosk/quick-service — see [scope memory](#engine-scope-decisions) |
| **Finance + Tax** ([§9](TECHNICAL_DESIGN.md)) | CoA seed, auto-journals from POS + inventory, **manual journal post**, **Trial Balance / P&L / Balance Sheet reports**, **period close (closing journal → Laba Ditahan)**, cross-engine **PERIOD_CLOSED** guard, **PPN reports + e-Faktur CSV export** | /finance/{journals,manual,reports/*,periods,tax,chart-of-accounts} | Reports + manual + close + Indonesian VAT |
| **Admin** | tenant lifecycle, subscription + engine grants, users + capabilities | /admin/{users,settings} | Adequate |

### Engine scope decisions

The "what's deliberately deferred" list (so future agents don't read empty spots as bugs) lives in each engine's [memory note](.claude/memory/). Highlights:

- **POS:** dine-in tables work (seat → ring orders → release). Deferred: reserve, move/merge sessions, split-bill within a session, hold orders, KDS WebSocket / stations, offline-first sync (§6.8) — IndexedDB outbox + service worker not yet built.
- **Inventory:** no Procurement Engine 4 (no PO / 3-way match), no batches / FEFO / transfers / waste log (Sprint 8 features).
- **Finance:** no cashflow statement, no period reopen, no bank reconciliation. PPh 21 / BPJS need HR engine first.
- **Tax:** e-Faktur CSV is real DJP FK column order and NPWP / NAMA / ALAMAT_LENGKAP fill from the attached customer; `NOMOR_FAKTUR` still blank (requires NSFP allocation from a real DJP merchant account).
- **Customers:** master + NPWP capture done. Loyalty / customer-specific pricing not built.

## What's deferred (and how to migrate)

The local-first defaults below are deliberate. Each has a swap point so production can move to GCP without touching domain code.

| Concern | Local now | Cloud target | Swap point |
|---|---|---|---|
| **AuthN provider** | Self-hosted email + password (scrypt-hashed) — HS256 JWT signed with `JWT_SECRET`. | Same — but rotate `JWT_SECRET` per env and store in Secret Manager. | No swap. Sign-up / login / password-reset live under `/v1/auth/*` ([auth/routes.ts](apps/api/src/modules/auth/routes.ts)); see [admin/users](apps/api/src/modules/admin/internal/users.ts) for the OWNER-driven invite flow. |
| **Event bus** | `LogPublisher` (structured stdout) | Google Pub/Sub | Implement `PubSubPublisher` in [publisher.ts](apps/api/src/lib/publisher.ts) (commented stub). The `DomainEvent` shape is already §4.4-compliant. |
| **Relay deployment** | In-process inside `api` | Standalone Cloud Run worker | Move `startRelay(...)` from [server.ts](apps/api/src/server.ts) into `apps/event-relay-worker/src/main.ts`. Connection uses `kasiros_analytics` already. |
| **Logs** | JSON to stdout via Pino | Cloud Logging | No code change — Cloud Run ingests stdout JSON automatically. |
| **Metrics / traces** | Not wired | OpenTelemetry → Cloud Trace / Monitoring | Add `@opentelemetry/auto-instrumentations-node` boot in `apps/api/src/server.ts`. |
| **Rate limiting** | Not wired | Token bucket in Redis (already running) | Add `@fastify/rate-limit` with `redis: createClient(REDIS_URL)`. |
| **Object storage** | Not used yet | GCS (`kasiros-media-{tenant_id}`) | Add `apps/api/src/lib/storage.ts` with a `LocalDiskStorage` and `GcsStorage` behind one interface. |
| **Audit verification** | Trigger only | Daily job committing chain hash to GCS Object Lock | Add `apps/audit-verify-worker`. The chain itself already detects tampering. |
| **Hosted DB** | Postgres 16 in compose | Cloud SQL HA + read replica | Just point `DATABASE_URL` (and `DATABASE_URL_RO` for reports) at the new instance. |

## Deployment

Two postures, both supported:

### Dev — `pnpm dev` style

```bash
docker compose up -d --build
```

Bind-mounts source, `tsx watch` for api, `next dev` for web, single-stage Dockerfiles. Fast feedback, not production.

### Production — multi-stage built images

```bash
JWT_SECRET=<strong-random> \
NEXT_PUBLIC_API_URL=https://api.your-domain.example \
pnpm docker:prod
# equivalent to:
# docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

The prod compose ([docker-compose.prod.yml](docker-compose.prod.yml)) layers on top of the dev one and:

- Builds [apps/api/Dockerfile](apps/api/Dockerfile) (deps → typecheck-verify → slim runtime) and [apps/web/Dockerfile](apps/web/Dockerfile) (deps → `next build` → slim runtime) as multi-stage. A broken typecheck or build fails the image tag.
- Drops the bind mount — images contain everything they need.
- `NODE_ENV=production` on api + web. [apps/api/src/lib/env.ts](apps/api/src/lib/env.ts) validates at boot: requires `JWT_SECRET` (rejects the dev `changeme` value), and forbids `DATABASE_URL` using the `postgres` superuser (bypasses RLS).
- `restart: unless-stopped` on every service.
- Healthchecks (`/health` on api, `/api/healthz` on web, `pg_isready` on db) block dependents from starting unhealthy.
- Migrations stay a separate one-shot service: `kasiros_migrate` runs as superuser, then exits; api connects as `kasiros_app`.

`NEXT_PUBLIC_API_URL` is baked into the web bundle at build time — set the build arg if the prod API origin isn't `http://localhost:4000`.

The design target ([ARCHITECTURE.md](ARCHITECTURE.md)) is still Cloud Run + Cloud SQL HA. The Dockerfiles in this repo are Cloud-Run-shape (image-in, env-out, no local state) so the same images can ship there — point a Cloud Build trigger at the API Dockerfile and deploy the resulting image. A future hardening step is to pre-compile the API source to JS with `tsc` instead of running `tsx` at runtime (workspace packages currently expose `main: src/index.ts`, so this is a multi-package refactor).

## End-to-end tests

A tiny Playwright suite exercises the actual browser → web → api wiring:

```bash
pnpm e2e:install     # one-time — installs Chromium
pnpm e2e             # run headless
pnpm e2e:ui          # interactive (Playwright UI mode)
```

Specs live in [e2e/tests/](e2e/tests/). The suite covers the bootstrap happy path: login → onboarding → dashboard with all engine links visible. Each spec is independent (fresh tenant + user per run).

Why this in addition to vitest + smoke? Vitest is in-process (`app.inject`), smoke scripts hit the API directly with fetch — neither exercises the actual React UI or the JWT mint that runs in the browser. The e2e suite catches the class of bugs that only show up when a real browser drives the real UI.

Either of these is a sensible next step depending on target environment:

1. **Cloud Run path:** rewrite both Dockerfiles multi-stage, drop the bind mount, set `pnpm start`. Add Cloud Build trigger. Use Secret Manager for `JWT_SECRET`.
2. **VPS / on-prem path:** same multi-stage Dockerfiles + a `docker-compose.prod.yml` with `restart: unless-stopped`, no bind mount, prod env vars from `.env.production`.

## Migrations

```bash
pnpm --filter @kasiros/db migrate
```

- Files live in [packages/db/migrations/](packages/db/migrations/), applied alphabetically.
- The runner records `name` + SHA-256 checksum in `_kasiros_migrations` and refuses to re-run a changed file (forces an explicit new migration).
- Inside compose, the `migrate` service runs them once before `api` starts (`service_completed_successfully`).
- Migrations run as the `postgres` superuser (bypasses RLS); the api connects as `kasiros_app` (subject to RLS). Workers that need cross-tenant reads connect as `kasiros_analytics`.

## Repo conventions

- Drizzle schemas in `packages/db/src/schema/*.ts`; SQL migrations are hand-authored in `packages/db/migrations/*.sql`. Schema files document intent; migrations are the source of truth applied to the DB.
- All Fastify plugins are wrapped with `fastify-plugin` so their hooks escape per-plugin encapsulation.
- The db plugin is split into `dbPlugin` (open tx, registered first) and `dbCommitPlugin` (commit, registered LAST) so any plugin in between writes inside the same transaction.

## Useful commands

```bash
docker compose ps                                                # status
docker compose logs -f api                                       # tail api logs
docker compose exec db psql -U postgres -d kasiros               # psql shell
docker compose exec -T api sh -c "yes | pnpm install"            # refresh container deps after host pnpm install
pnpm --filter @kasiros/db migrate                                # apply pending migrations from host
```
