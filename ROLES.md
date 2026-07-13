# Roles &amp; Access Matrix

## Two-Layer Architecture

KasirOS has **two independent identity layers**. A single human can hold roles in both — or just one.

| Layer | Who | Identity | Console | Examples |
|---|---|---|---|---|
| **Platform Management (SaaS)** | KasirOS staff / platform operators | `platform_user_role` rows on `auth_user` | `/platform/*` | List tenants, suspend/resume a tenant, reset any user's password, view cross-tenant audit |
| **Business Operations (Tenant)** | Merchant staff (the customer) | `tenant_user` + `tenant_user_role` | `/admin/*` + engine routes | Manage own staff, run POS, close periods, see only their own data |

The layers never mix at the data layer. Tenant users are constrained by RLS. Platform users only see cross-tenant data through narrow SECURITY DEFINER functions, and every action they take is recorded in `platform_audit_log`.

**Strict mutual exclusion.** A given `auth_user` is **either** a tenant identity **or** a platform identity, never both. The API refuses any operation that would put one row in both layers:
- Granting a `PLATFORM_*` role to someone with a `tenant_user` row → 400
- Inviting/attaching someone with a platform role into a tenant → 400
- Bootstrapping a tenant from a platform admin's identity → 400

To switch a person between layers, revoke from the source first, then grant on the target. See [PLATFORM.md](PLATFORM.md#identity-layer-mutual-exclusion-invariant) for the full rationale.

For the SaaS-side workflows and the platform role/permission matrix, see [PLATFORM.md](PLATFORM.md). The rest of this document covers the **tenant** layer.

---

Source of truth:

- **Role catalog + permissions** → [packages/contracts/src/permissions.ts](packages/contracts/src/permissions.ts)
- **API enforcement** → `requirePermission('<code>')` on 178 endpoints (`apps/api/src/modules/**`)
- **Sidebar visibility** → [apps/web/components/sidebar.tsx](apps/web/components/sidebar.tsx) — each nav item declares a `requires:` permission; if the user's roles don't unlock it, the item is hidden
- **What the current user can do** → `GET /v1/admin/me/capabilities` (computed live; sidebar reads this)

Roles are **additive** — give a user `KASIR + SUPERVISOR` and they get every permission either role unlocks. There are no negative grants.

---

## TL;DR per role

| Role | One-line shape | Typical user |
|---|---|---|
| `OWNER` | Full control of the tenant. Only role that can bootstrap, grant other OWNER roles, or close periods. | Founder / business owner |
| `ADMIN` | Everything OWNER can do *except* writing the `tenants` row itself. Day-to-day "manager" account. | Operations / store manager |
| `SUPERVISOR` | Run POS like a cashier, plus authorize voids and refunds. No finance / inventory writes. | Shift lead |
| `KASIR` | POS terminal + view-only stock. Cannot void, refund, manage inventory, or see finance. | Cashier |
| `INVENTORY` | Stock + recipes + procurement (suppliers, POs). No POS, no finance, no HR. | Warehouse / kitchen lead |
| `FINANCE` | All financial reports + manual journals + period close + tax + payroll runs. Read-only on inventory + employees. | Accountant / bookkeeper |

---

## Sidebar visibility per role

Hidden items don't appear in the left nav. They're also gated server-side, so URL-typing returns 403.

Legend: ✅ visible · ⛔ hidden

| Nav item | Path | OWNER | ADMIN | SUPERVISOR | KASIR | INVENTORY | FINANCE |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Dashboard | `/` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **POS** ||||||||
| POS Terminal | `/pos` | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ |
| Transactions | `/pos/transactions` | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ |
| KDS | `/pos/kds` | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ |
| Tables | `/pos/tables` | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ |
| Shifts | `/pos/shifts` | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ |
| Outlets | `/pos/outlets` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| **Master** ||||||||
| Master Barang | `/master/products` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Customers | `/master/customers` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Inventory** ||||||||
| Stock balances | `/inventory/balances` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Movements | `/inventory/movements` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Batches (FEFO) | `/inventory/batches` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Warehouses | `/inventory/warehouses` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| Ingredients | `/inventory/ingredients` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| Recipes | `/inventory/recipes` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| Goods receipts | `/inventory/goods-receipts` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| Stock opname | `/inventory/opname` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| **Procurement** ||||||||
| Suppliers | `/procurement/suppliers` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| Purchase orders | `/procurement/purchase-orders` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ |
| **HR + Payroll** ||||||||
| Employees | `/hr/employees` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Payroll | `/hr/payroll` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| **Finance** ||||||||
| Journals | `/finance/journals` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Manual journal | `/finance/journals/manual` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Trial balance | `/finance/reports/trial-balance` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Income statement | `/finance/reports/income-statement` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Balance sheet | `/finance/reports/balance-sheet` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Tax (PPN) | `/finance/tax` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Tax calendar | `/finance/tax/calendar` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| NSFP | `/finance/tax/nsfp` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| Periods | `/finance/periods` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| CoA | `/finance/chart-of-accounts` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| **Admin** ||||||||
| Users | `/admin/users` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| Settings | `/admin/settings` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |

> **Engineering docs** (README, ARCHITECTURE, TECHNICAL_DESIGN, etc.) are on the **platform console** at `/platform/docs`, not the tenant dashboard. See [PLATFORM.md](PLATFORM.md).

---

## Permission matrix

These are the permission codes checked by `requirePermission()` in the API. The sidebar links above use a subset; this table is the complete catalog.

| Permission | OWNER | ADMIN | SUPERVISOR | KASIR | INVENTORY | FINANCE | Where it's checked |
|---|:-:|:-:|:-:|:-:|:-:|:-:|---|
| `tenant.read` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | List users, list tenants, read settings |
| `tenant.write` | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | ⛔ | Bootstrap a tenant, invite/edit/disable users |
| `master.product.read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | Read products, customers, stock, batches, movements |
| `master.product.write` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ | Edit products, recipes, warehouses, outlets, opname, GRN |
| `pos.transaction.create` | ✅ | ✅ | ✅ | ✅ | ⛔ | ⛔ | Open shift, commit sale, KDS transitions |
| `pos.transaction.void` | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ | Reverse a posted sale (journal + stock + KDS in one tx) |
| `pos.transaction.refund` | ✅ | ✅ | ✅ | ⛔ | ⛔ | ⛔ | Issue a partial / full refund |
| `procurement.supplier.write` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ | Add / edit suppliers |
| `procurement.po.write` | ✅ | ✅ | ⛔ | ⛔ | ✅ | ⛔ | Draft / edit purchase orders |
| `procurement.po.approve` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | Approve a PO so it can be received against |
| `hr.employee.read` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | List employees, view PTKP / salary info |
| `hr.employee.write` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | Add / edit employees |
| `hr.payroll.read` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | View payroll periods + runs |
| `hr.payroll.run` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | Fire a payroll run (posts the journal) |
| `finance.report.read` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | TB / P&L / BS / Tax / CoA / Journals view |
| `finance.journal.manual_post` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | Post a manual journal entry |
| `finance.period.close` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | Close a fiscal period (with closing journal) |
| `finance.config` | ✅ | ✅ | ⛔ | ⛔ | ⛔ | ✅ | NSFP allocations, tax calendar overrides |

---

## A few nuances

- **Hiding ≠ blocking.** The sidebar filter is a UX improvement. Security comes from `requirePermission()` middleware on every endpoint — a hidden URL still 403s if typed directly. Both layers agree, but the API is the boundary.
- **JWT claims are advisory.** The JWT carries `rol` and `out` for offline POS hints, but the server **re-reads** roles from `tenant_user_role` on every request via the `userResolution` plugin. So role changes take effect on the next request — no re-login.
- **Outlet scope.** `tenant_user_outlet_scope` (DB) and the multi-outlet picker (admin/users UI) let you restrict a user to specific outlets. The data is loaded into `request.dbUserOutlets`, but at present no endpoint enforces it — that's an open item. Today an "outlet-scoped" KASIR sees all outlets they could enumerate via POS.
- **SUPERVISOR vs KASIR.** Both see the same nav. The only difference shows up at action time: SUPERVISOR's POS shows the void/refund buttons, KASIR's doesn't. (Both checks are server-side.)
- **FINANCE sees inventory pages.** Because `master.product.read` is granted to FINANCE so they can attach products to manual journals. They cannot *write* — Warehouses / Recipes / GRN / Opname stay hidden.
- **Only OWNER bootstraps.** `tenant.write` is OWNER-only, used the one time when bootstrapping a fresh tenant. ADMIN can do everything else (including inviting new OWNERs).

---

## Workflow examples

**"Add a cashier to my Senja outlet"**

1. Log in as OWNER (or ADMIN).
2. /admin/users → **Invite by email** → paste their email, click *Suggest* for a password.
3. Pick role `KASIR`.
4. If you have multiple outlets, tick the outlet(s) they should be able to act in.
5. Send them the email + password securely. They sign in at /login.

Result: they see exactly the nav in the KASIR column above.

**"Hire a bookkeeper but they shouldn't see the cashier UI"**

1. Invite them with role `FINANCE` only.
2. They land in the Dashboard. POS tabs are hidden; Finance + Tax + Payroll + Employees are visible.

**"Promote my shift lead to also handle inventory"**

1. /admin/users → pencil icon next to their row → add `INVENTORY` to the existing `SUPERVISOR`.
2. They keep POS / void / refund AND gain warehouses / recipes / GRN / suppliers / POs.
3. Change is live on their next API request — no re-login needed.

**"Audit who has OWNER access"**

1. /admin/users — OWNER badge appears on the row.
2. To remove: pencil icon → uncheck OWNER → save. Refused if it's *your own* row (server guard).
