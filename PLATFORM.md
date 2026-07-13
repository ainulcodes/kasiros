# Platform Management (SaaS) Console

The `/platform` console is the **SaaS-operator surface** — the place KasirOS staff use to support customers. It's deliberately separate from the tenant console:

- A KasirOS **OWNER** of a customer tenant has full power inside that tenant's data and zero visibility into anyone else's.
- A KasirOS **PLATFORM_OWNER** has no automatic tenant data access at all — they see tenant metadata (name, plan, status, member count), can suspend/resume, and can reset member passwords. They **cannot read sales, journals, or inventory** for any tenant.

For the tenant-side roles see [ROLES.md](ROLES.md).

## Identity-Layer Mutual Exclusion (Invariant)

**A single `auth_user` cannot belong to both layers.** The API enforces this in three places:

| Attempt | Enforcement point | Response |
|---|---|---|
| Grant a `PLATFORM_*` role to a user with any `tenant_user` row | `POST /v1/platform/users/:id/roles` | 400 — "platform identities are strictly separate" |
| Invite/attach a user with any `platform_user_role` row into a tenant | `POST /v1/admin/users` | 400 — "revoke their platform roles first" |
| Bootstrap a new tenant from an identity with any `platform_user_role` row | `POST /v1/admin/tenants` | 400 — "sign up a separate account" |

**Why this matters:**

- **One audit trail per identity** — never ambiguity about which hat someone was wearing
- **No accidental impersonation** — a support staff can't "log in as the tenant" by mistake
- **No mixed authority** — tenant data stays gated by RLS; cross-tenant data only via SECURITY DEFINER + audit
- **Clean upgrade path to formal impersonation** — when we add "view as this OWNER" later, it'll be an explicit, time-limited, audited platform action with the platform identity preserved in the log

**To migrate** a tenant user into a platform admin (or vice versa), revoke from the source layer first, then grant on the target layer. There is no shortcut by design.

## Platform roles

| Role | What it can do | Typical user |
|---|---|---|
| `PLATFORM_OWNER` | Everything — manage tenants, suspend, resume, reset passwords, view audit, grant other platform roles | KasirOS founder / lead engineer |
| `PLATFORM_SUPPORT` | View tenants, suspend/resume, reset member passwords, view audit. Cannot grant platform roles. | Support staff / customer success |
| `PLATFORM_READONLY` | View tenants + audit + health. No writes. | Auditor / accountant reviewing logs |

## Permission matrix

| Permission | PLATFORM_OWNER | PLATFORM_SUPPORT | PLATFORM_READONLY | Where it's checked |
|---|:-:|:-:|:-:|---|
| `platform.tenant.read` | ✅ | ✅ | ✅ | `/v1/platform/tenants*`, `/me` |
| `platform.tenant.suspend` | ✅ | ✅ | ⛔ | `POST /v1/platform/tenants/:id/suspend` |
| `platform.tenant.resume` | ✅ | ✅ | ⛔ | `POST /v1/platform/tenants/:id/resume` |
| `platform.user.reset_password` | ✅ | ✅ | ⛔ | `POST /v1/platform/users/:id/reset-password` |
| `platform.audit.read` | ✅ | ✅ | ✅ | `GET /v1/platform/audit` |
| `platform.system.health` | ✅ | ✅ | ✅ | `GET /v1/platform/health` |
| `platform.role.grant` | ✅ | ⛔ | ⛔ | `POST/DELETE /v1/platform/users/:id/roles[/:roleCode]` |

## Tenant lifecycle

`tenants.status` is one of `active`, `suspended`, `archived`.

### When status is `active`

Normal operation. All engine routes work for tenant users.

### When status is `suspended` or `archived`

A `tenantSuspension` middleware on the API blocks every engine route with `403 TENANT_SUSPENDED`. The error body carries `details.reason` and `details.allowed_paths` so the UI can render a banner.

**Allowed during suspension:**
- `/v1/auth/*` — login, password reset, etc.
- `/v1/admin/me/capabilities` — so the dashboard can render the suspension banner
- `/v1/admin/me/account-status` — returns suspension reason + support contact
- `/v1/platform/*` — platform admins still operate

The web UI surfaces the suspension as a top banner across every tenant page so the user always sees why their actions are failing.

### Resuming

`POST /v1/platform/tenants/:id/resume` — `suspended_at` / `suspend_reason` are cleared and engine routes start working again on the next request.

## API surface

All `/v1/platform/*` routes require a platform role. The list:

| Method | Path | Required permission |
|---|---|---|
| GET | `/v1/platform/me` | (any platform role) |
| GET | `/v1/platform/tenants` | `platform.tenant.read` |
| GET | `/v1/platform/tenants/:id` | `platform.tenant.read` |
| POST | `/v1/platform/tenants/:id/suspend` | `platform.tenant.suspend` |
| POST | `/v1/platform/tenants/:id/resume` | `platform.tenant.resume` |
| POST | `/v1/platform/users/:id/reset-password` | `platform.user.reset_password` |
| GET | `/v1/platform/audit` | `platform.audit.read` |
| GET | `/v1/platform/health` | `platform.system.health` |
| GET | `/v1/platform/docs` (+ `/:slug`) | `platform.tenant.read` |
| GET | `/v1/platform/roles` | `platform.tenant.read` |
| POST | `/v1/platform/users/:id/roles` | `platform.role.grant` |
| DELETE | `/v1/platform/users/:id/roles/:roleCode` | `platform.role.grant` |

## Audit log

Every meaningful platform action lands in `platform_audit_log`:

- `platform.tenant.view`, `platform.tenant.suspend`, `platform.tenant.resume`
- `platform.user.reset_password`
- `platform.role.grant`, `platform.role.revoke`

The table is granted `INSERT` only — `UPDATE` and `DELETE` are revoked from `kasiros_app` in migration 0031, so once an event is recorded it stays put.

## How to get the first platform admin

There's a chicken-and-egg: `platform.role.grant` is restricted to `PLATFORM_OWNER`, but you need one to grant the first one.

**Dev / demo:**

```bash
PLATFORM_ROLE=PLATFORM_OWNER node scripts/seed-demo.mjs
```

The seed script promotes the demo user via direct `psql`.

**Production (future):**

A `pnpm platform:promote <email>` CLI that connects as `postgres` and writes the row. Same shape as the seed, just hardened.

## SECURITY DEFINER surface

The `kasiros_app` Postgres role is `NOBYPASSRLS`. To read cross-tenant data, the platform module calls five SECURITY DEFINER functions defined in migration 0031:

| Function | What it returns |
|---|---|
| `platform_roles_for_user(text)` | Platform role(s) for a user (used by login + the request middleware) |
| `platform_list_tenants()` | Every tenant: id, name, status, plan, member count |
| `platform_tenant_summary(text)` | One tenant's full detail |
| `platform_tenant_members(text)` | Members of one tenant (no transactional data) |
| `platform_set_tenant_status(text,text,text,text)` | Atomic status flip with reason + audit fields |

If you need to expose more cross-tenant data later, write a new SECURITY DEFINER function for it. **Never** grant `BYPASSRLS` to `kasiros_app`.

## Workflow examples

### "Suspend a tenant for non-payment"

1. Sign in to the platform console (`/platform`).
2. **Tenants** → click the row.
3. Enter the reason ("payment overdue — invoice INV-2026-0042"), click **Suspend**.
4. The tenant's users still see the dashboard but every engine call returns 403 with a banner: "This workspace is suspended. payment overdue — invoice INV-2026-0042. Contact support to restore access."
5. After payment clears, hit **Resume**.

Audit trail: two rows in `platform_audit_log` (suspend + resume) with your actor id, the reason, and IP.

### "Customer locked themselves out — reset OWNER's password"

1. **Tenants** → click their row.
2. Find the OWNER in the Members table.
3. Click the key icon → **Mint reset link**.
4. Copy the link from the banner, send it to the customer via your support channel.
5. Audit trail: one `platform.user.reset_password` row.

### "Promote a new support hire"

1. The hire signs up at `/signup` like a normal user (no tenant needed).
2. You (as PLATFORM_OWNER) call `POST /v1/platform/users/:id/roles` with `{ role_code: 'PLATFORM_SUPPORT' }`.
3. They sign in and land at `/platform` directly.

(UI for this lives at `/platform/users` — TODO if not yet built; the API is already in place.)

## What's deferred

Tracked in [SPRINT_PLAN.md](SPRINT_PLAN.md):

- **Billing / plan editing** — tenants.plan_id is read-only here today.
- **Per-tenant feature flags** — flip individual engines on/off per tenant via UI.
- **Impersonation** ("view as this OWNER") — needs session isolation + extra audit.
- **Platform MFA** — should ship before production.
- **Bulk operations** — bulk suspend, bulk reset, bulk-mail.

## Source of truth

| Concern | File |
|---|---|
| Platform role catalog | [packages/contracts/src/permissions.ts](packages/contracts/src/permissions.ts) (`PLATFORM_ROLES`, `platformPermissions`) |
| Permission middleware | [apps/api/src/plugins/platformAuth.ts](apps/api/src/plugins/platformAuth.ts) |
| Suspension guard | [apps/api/src/plugins/tenantSuspension.ts](apps/api/src/plugins/tenantSuspension.ts) |
| Platform API | [apps/api/src/modules/platform/index.ts](apps/api/src/modules/platform/index.ts) |
| Audit helper | [apps/api/src/lib/platformAudit.ts](apps/api/src/lib/platformAudit.ts) |
| DB schema | [packages/db/migrations/0031_platform.sql](packages/db/migrations/0031_platform.sql) |
| Drizzle schema | [packages/db/src/schema/platform.ts](packages/db/src/schema/platform.ts) |
| Web console | [apps/web/app/platform/](apps/web/app/platform/) |
