// Permission matrix per TECHNICAL_DESIGN §4.1 / PRD §22.2.
// Static, additive. Each key is `<engine>.<resource>.<action>`; value is the
// list of roles allowed to perform it.
//
// AuthZ is checked by Fastify decorator `requirePermission(...)` defined in apps/api.

export const ROLES = ['OWNER', 'ADMIN', 'SUPERVISOR', 'KASIR', 'INVENTORY', 'FINANCE'] as const;
export type Role = (typeof ROLES)[number];

export const permissions = {
  // Tenant lifecycle (caller is implicitly creating their own tenant row,
  // RLS pins it to the JWT tid — only OWNER may bootstrap).
  'tenant.read':              ['OWNER', 'ADMIN'],
  'tenant.write':             ['OWNER'],

  // Master Barang (§7)
  'master.product.read':      ['OWNER', 'ADMIN', 'SUPERVISOR', 'KASIR', 'INVENTORY', 'FINANCE'],
  'master.product.write':     ['OWNER', 'ADMIN', 'INVENTORY'],

  // POS (§6) — placeholders for upcoming sprints
  'pos.transaction.create':   ['OWNER', 'ADMIN', 'SUPERVISOR', 'KASIR'],
  'pos.transaction.void':     ['OWNER', 'ADMIN', 'SUPERVISOR'],
  'pos.transaction.refund':   ['OWNER', 'ADMIN', 'SUPERVISOR'],

  // Finance (§9)
  'finance.report.read':      ['OWNER', 'ADMIN', 'FINANCE'],
  'finance.journal.manual_post': ['OWNER', 'ADMIN', 'FINANCE'],
  'finance.period.close':     ['OWNER', 'ADMIN', 'FINANCE'],
  // Configuration writes: NSFP allocations, tax calendar overrides, etc.
  'finance.config':           ['OWNER', 'ADMIN', 'FINANCE'],

  // Procurement — supplier master + PO lifecycle + receiving against PO.
  // Read perms reuse master.product.read; writes are scoped to OWNER/ADMIN/INVENTORY.
  'procurement.supplier.write': ['OWNER', 'ADMIN', 'INVENTORY'],
  'procurement.po.write':       ['OWNER', 'ADMIN', 'INVENTORY'],
  'procurement.po.approve':     ['OWNER', 'ADMIN'],

  // HR + Payroll
  'hr.employee.read':           ['OWNER', 'ADMIN', 'FINANCE'],
  'hr.employee.write':          ['OWNER', 'ADMIN'],
  'hr.payroll.read':            ['OWNER', 'ADMIN', 'FINANCE'],
  'hr.payroll.run':             ['OWNER', 'ADMIN', 'FINANCE']
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof permissions;

export function roleHasPermission(role: string, permission: Permission): boolean {
  const allowed = permissions[permission] as readonly string[];
  return allowed.includes(role);
}

// ── Platform Management (SaaS) layer ─────────────────────────────────────
//
// Platform RBAC is SEPARATE from tenant RBAC. A user with PLATFORM_OWNER has
// no automatic access to any tenant's data — they have to read it through
// the narrow /v1/platform/* surface (which audits every action).
//
// See ROLES.md "Two-Layer Architecture" for the operator-facing model.

export const PLATFORM_ROLES = ['PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_READONLY'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const platformPermissions = {
  // Read tenant list + details (cross-tenant, SECURITY DEFINER-backed).
  'platform.tenant.read':            ['PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_READONLY'],
  // Suspend a tenant (engine routes start 403ing TENANT_SUSPENDED).
  'platform.tenant.suspend':         ['PLATFORM_OWNER', 'PLATFORM_SUPPORT'],
  // Resume a suspended tenant.
  'platform.tenant.resume':          ['PLATFORM_OWNER', 'PLATFORM_SUPPORT'],
  // Mint a password-reset link for ANY auth_user (audit trail captures it).
  'platform.user.reset_password':    ['PLATFORM_OWNER', 'PLATFORM_SUPPORT'],
  // Read the platform_audit_log.
  'platform.audit.read':             ['PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_READONLY'],
  // Read system health (db pool, queue depth, etc).
  'platform.system.health':          ['PLATFORM_OWNER', 'PLATFORM_SUPPORT', 'PLATFORM_READONLY'],
  // Grant or revoke platform roles to/from other users. OWNER-only.
  'platform.role.grant':             ['PLATFORM_OWNER']
} as const satisfies Record<string, readonly PlatformRole[]>;

export type PlatformPermission = keyof typeof platformPermissions;

export function platformRoleHasPermission(
  role: string,
  permission: PlatformPermission
): boolean {
  const allowed = platformPermissions[permission] as readonly string[];
  return allowed.includes(role);
}
