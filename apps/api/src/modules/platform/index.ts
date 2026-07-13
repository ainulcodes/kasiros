import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { randomBytes, createHash } from 'node:crypto';
import {
  authUsers,
  passwordResetTokens,
  platformAuditLog,
  platformUserRoles,
  platformRoles,
  db
} from '@kasiros/db';
import {
  PLATFORM_ROLES,
  platformPermissions
} from '@kasiros/contracts';
import { fail, ERROR_CODES } from '../../lib/errors.js';
import { requirePlatformPermission } from '../../plugins/platformAuth.js';
import { recordPlatformAudit } from '../../lib/platformAudit.js';
import { getMailer } from '../../lib/mailer.js';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'http://localhost:3001';
const RESET_TOKEN_TTL_SECONDS = 60 * 60;

// /v1/platform/* — KasirOS staff cross-tenant operations.
//
// Every route checks a `platform.*` permission via `requirePlatformPermission`.
// Cross-tenant data reads go through SECURITY DEFINER functions (the only
// surfaces kasiros_app can use to bypass tenant RLS). Every write is recorded
// in `platform_audit_log` so support hires can be audited.

export async function registerPlatformRoutes(fastify: FastifyInstance) {
  // ── GET /me — capabilities for a platform admin ─────────────────────
  fastify.get('/me', async (request, reply) => {
    if (!request.user) return fail(reply, ERROR_CODES.UNAUTHORIZED, 'Unauthorized');
    const roles = request.platformRoles ?? [];
    if (roles.length === 0) {
      return fail(reply, ERROR_CODES.FORBIDDEN, 'No platform access');
    }
    // Distill permissions the user's platform roles unlock.
    const perms = (Object.entries(platformPermissions) as [string, readonly string[]][])
      .filter(([, allowed]) => roles.some((r) => allowed.includes(r)))
      .map(([key]) => key);
    return {
      data: {
        user: {
          id: request.user.sub,
          platform_roles: roles
        },
        permissions: perms
      }
    };
  });

  // ── GET /tenants — cross-tenant list ────────────────────────────────
  fastify.get(
    '/tenants',
    { preHandler: requirePlatformPermission('platform.tenant.read') },
    async (request) => {
      type Row = {
        tenant_id: string;
        name: string;
        status: string;
        plan_id: string | null;
        member_count: string;
        created_at: string;
        suspended_at: string | null;
        suspend_reason: string | null;
      };
      const result = await db.execute<Row>(sql`SELECT * FROM platform_list_tenants()`);
      const rows = (result as { rows?: Row[] }).rows ?? [];
      const q = (request.query as { status?: string; search?: string }) ?? {};
      const filtered = rows.filter((r) => {
        if (q.status && r.status !== q.status) return false;
        if (q.search) {
          const needle = q.search.toLowerCase();
          if (!r.name.toLowerCase().includes(needle) && !r.tenant_id.toLowerCase().includes(needle)) {
            return false;
          }
        }
        return true;
      });
      return {
        data: filtered.map((r) => ({
          tenant_id: r.tenant_id,
          name: r.name,
          status: r.status,
          plan_id: r.plan_id,
          member_count: Number(r.member_count),
          created_at: r.created_at,
          suspended_at: r.suspended_at,
          suspend_reason: r.suspend_reason
        }))
      };
    }
  );

  // ── GET /tenants/:id — detail with member list ──────────────────────
  fastify.get(
    '/tenants/:id',
    { preHandler: requirePlatformPermission('platform.tenant.read') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      type Row = {
        tenant_id: string; name: string; status: string;
        plan_id: string | null; created_at: string;
        suspended_at: string | null; suspended_by: string | null;
        suspend_reason: string | null; member_count: string;
      };
      const result = await db.execute<Row>(sql`SELECT * FROM platform_tenant_summary(${id})`);
      const row = (result as { rows?: Row[] }).rows?.[0];
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'tenant not found');

      type Member = {
        user_id: string; external_id: string; email: string | null;
        display_name: string | null; status: string; roles: string[];
        last_login_at: string | null;
      };
      const memResult = await db.execute<Member>(sql`SELECT * FROM platform_tenant_members(${id})`);
      const members = (memResult as { rows?: Member[] }).rows ?? [];

      // Audit the view — support staff snooping should be visible.
      await recordPlatformAudit({
        actorUserId: request.user!.sub,
        action: 'platform.tenant.view',
        targetType: 'tenant',
        targetId: id,
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return {
        data: {
          tenant_id: row.tenant_id,
          name: row.name,
          status: row.status,
          plan_id: row.plan_id,
          created_at: row.created_at,
          suspended_at: row.suspended_at,
          suspended_by: row.suspended_by,
          suspend_reason: row.suspend_reason,
          member_count: Number(row.member_count),
          members: members.map((m) => ({
            user_id: m.user_id,
            external_id: m.external_id,
            email: m.email,
            display_name: m.display_name,
            status: m.status,
            roles: m.roles,
            last_login_at: m.last_login_at
          }))
        }
      };
    }
  );

  // ── POST /tenants/:id/suspend ───────────────────────────────────────
  fastify.post(
    '/tenants/:id/suspend',
    { preHandler: requirePlatformPermission('platform.tenant.suspend') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { reason?: unknown };
      const reason = typeof body.reason === 'string' ? body.reason.slice(0, 1000) : null;

      type Row = { tenant_id: string; status: string; suspended_at: string; suspend_reason: string | null };
      const result = await db.execute<Row>(sql`
        SELECT * FROM platform_set_tenant_status(${id}, 'suspended', ${request.user!.sub}, ${reason})
      `);
      const row = (result as { rows?: Row[] }).rows?.[0];
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'tenant not found');

      await recordPlatformAudit({
        actorUserId: request.user!.sub,
        action: 'platform.tenant.suspend',
        targetType: 'tenant',
        targetId: id,
        metadata: { reason },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: { tenant_id: row.tenant_id, status: row.status, reason: row.suspend_reason } };
    }
  );

  // ── POST /tenants/:id/resume ────────────────────────────────────────
  fastify.post(
    '/tenants/:id/resume',
    { preHandler: requirePlatformPermission('platform.tenant.resume') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      type Row = { tenant_id: string; status: string };
      const result = await db.execute<Row>(sql`
        SELECT * FROM platform_set_tenant_status(${id}, 'active', ${request.user!.sub}, NULL)
      `);
      const row = (result as { rows?: Row[] }).rows?.[0];
      if (!row) return fail(reply, ERROR_CODES.NOT_FOUND, 'tenant not found');

      await recordPlatformAudit({
        actorUserId: request.user!.sub,
        action: 'platform.tenant.resume',
        targetType: 'tenant',
        targetId: id,
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: { tenant_id: row.tenant_id, status: row.status } };
    }
  );

  // ── POST /users/:id/reset-password ──────────────────────────────────
  // Cross-tenant version of /v1/admin/users/:id/reset-password — works
  // against `auth_user.id` directly (not a tenant_user row).
  fastify.post(
    '/users/:id/reset-password',
    { preHandler: requirePlatformPermission('platform.user.reset_password') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [authUser] = await db
        .select()
        .from(authUsers)
        .where(eq(authUsers.id, id))
        .limit(1);
      if (!authUser) return fail(reply, ERROR_CODES.NOT_FOUND, 'auth user not found');

      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(rawToken).digest();
      await db.insert(passwordResetTokens).values({
        tokenHash,
        authUserId: authUser.id,
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_SECONDS * 1000)
      });

      const resetUrl = `${APP_BASE_URL}/auth/reset-password?token=${rawToken}`;
      await getMailer().send({
        to: authUser.email,
        subject: 'KasirOS password reset (platform-initiated)',
        text:
          `Hi,\n\nA KasirOS platform administrator initiated a password reset for your account.\n` +
          `Set a new password at:\n\n  ${resetUrl}\n\n` +
          `This link expires in 1 hour. If you didn't expect this, contact KasirOS support.\n`
      });

      await recordPlatformAudit({
        actorUserId: request.user!.sub,
        action: 'platform.user.reset_password',
        targetType: 'auth_user',
        targetId: id,
        metadata: { target_email: authUser.email },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return {
        data: {
          reset_url: resetUrl,
          expires_in_seconds: RESET_TOKEN_TTL_SECONDS,
          email: authUser.email
        }
      };
    }
  );

  // ── GET /audit ──────────────────────────────────────────────────────
  fastify.get(
    '/audit',
    { preHandler: requirePlatformPermission('platform.audit.read') },
    async (request) => {
      const q = (request.query as {
        from?: string; to?: string; action?: string; target_id?: string; limit?: string;
      }) ?? {};
      const limit = Math.min(500, Math.max(1, Number(q.limit ?? 100)));

      const conditions = [];
      if (q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from)) {
        conditions.push(gte(platformAuditLog.createdAt, new Date(q.from)));
      }
      if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) {
        const end = new Date(q.to);
        end.setUTCHours(23, 59, 59, 999);
        conditions.push(lte(platformAuditLog.createdAt, end));
      }
      if (q.action) conditions.push(eq(platformAuditLog.action, q.action));
      if (q.target_id) conditions.push(eq(platformAuditLog.targetId, q.target_id));

      const rows = await db
        .select()
        .from(platformAuditLog)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(platformAuditLog.createdAt))
        .limit(limit);

      return { data: rows };
    }
  );

  // ── GET /health — basic system health snapshot ──────────────────────
  fastify.get(
    '/health',
    { preHandler: requirePlatformPermission('platform.system.health') },
    async () => {
      type Row = { count: string };
      const tenantsRes = await db.execute<Row>(sql`SELECT COUNT(*)::text AS count FROM tenants`);
      const suspendedRes = await db.execute<Row>(sql`SELECT COUNT(*)::text AS count FROM tenants WHERE status = 'suspended'`);
      const usersRes = await db.execute<Row>(sql`SELECT COUNT(*)::text AS count FROM auth_user`);
      const auditRes = await db.execute<Row>(sql`SELECT COUNT(*)::text AS count FROM platform_audit_log WHERE created_at >= now() - INTERVAL '24 hours'`);
      const r = (res: typeof tenantsRes) =>
        Number(((res as { rows?: Row[] }).rows?.[0]?.count) ?? '0');
      return {
        data: {
          tenants_total:        r(tenantsRes),
          tenants_suspended:    r(suspendedRes),
          auth_users_total:     r(usersRes),
          platform_audit_24h:   r(auditRes)
        }
      };
    }
  );

  // ── GET /roles + POST /users/:id/roles + DELETE /users/:id/roles/:roleId ──
  // Manage platform role assignments. OWNER-only by default.
  fastify.get(
    '/roles',
    { preHandler: requirePlatformPermission('platform.tenant.read') },
    async () => {
      const list = await db.select().from(platformRoles).orderBy(platformRoles.id);
      return { data: list };
    }
  );

  fastify.post(
    '/users/:id/roles',
    { preHandler: requirePlatformPermission('platform.role.grant') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { role_code?: unknown };
      const code = typeof body?.role_code === 'string' ? body.role_code : '';
      if (!(PLATFORM_ROLES as readonly string[]).includes(code)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'invalid role_code',
          { allowed: PLATFORM_ROLES });
      }
      const [role] = await db
        .select()
        .from(platformRoles)
        .where(eq(platformRoles.code, code))
        .limit(1);
      if (!role) return fail(reply, ERROR_CODES.NOT_FOUND, 'role not found');

      const [authUser] = await db
        .select({ id: authUsers.id, email: authUsers.email })
        .from(authUsers)
        .where(eq(authUsers.id, id))
        .limit(1);
      if (!authUser) return fail(reply, ERROR_CODES.NOT_FOUND, 'auth user not found');

      // Identity-layer mutual exclusion: a user cannot be both a tenant
      // member AND a platform admin. The two audit trails must stay clean.
      // To convert a tenant user into a platform user, first remove them
      // from every tenant.
      const tenantCheck = await db.execute<{ count: string }>(sql`
        SELECT COUNT(*)::text AS count FROM tenant_user WHERE external_id = ${id}
      `);
      const tenantCount = Number(
        (tenantCheck as { rows?: { count: string }[] }).rows?.[0]?.count ?? '0'
      );
      if (tenantCount > 0) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'this user is already a tenant member — platform identities are strictly separate. Remove all tenant memberships first.');
      }

      await db
        .insert(platformUserRoles)
        .values({ userId: id, roleId: role.id, grantedBy: request.user!.sub })
        .onConflictDoNothing();

      await recordPlatformAudit({
        actorUserId: request.user!.sub,
        action: 'platform.role.grant',
        targetType: 'auth_user',
        targetId: id,
        metadata: { role: code, target_email: authUser.email },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: { user_id: id, role: code } });
    }
  );

  fastify.delete(
    '/users/:id/roles/:roleCode',
    { preHandler: requirePlatformPermission('platform.role.grant') },
    async (request, reply) => {
      const { id, roleCode } = request.params as { id: string; roleCode: string };
      const [role] = await db
        .select()
        .from(platformRoles)
        .where(eq(platformRoles.code, roleCode))
        .limit(1);
      if (!role) return fail(reply, ERROR_CODES.NOT_FOUND, 'role not found');

      // Don't let the last PLATFORM_OWNER lock themselves out.
      if (roleCode === 'PLATFORM_OWNER') {
        const ownerCountRes = await db.execute<{ count: string }>(sql`
          SELECT COUNT(*)::text AS count
          FROM platform_user_role pur
          JOIN platform_role pr ON pr.id = pur.role_id
          WHERE pr.code = 'PLATFORM_OWNER'
        `);
        const total = Number((ownerCountRes as { rows?: { count: string }[] }).rows?.[0]?.count ?? 0);
        if (total <= 1) {
          return fail(reply, ERROR_CODES.VALIDATION,
            'cannot revoke the last PLATFORM_OWNER — promote someone else first');
        }
      }

      await db
        .delete(platformUserRoles)
        .where(and(
          eq(platformUserRoles.userId, id),
          eq(platformUserRoles.roleId, role.id)
        ));

      await recordPlatformAudit({
        actorUserId: request.user!.sub,
        action: 'platform.role.revoke',
        targetType: 'auth_user',
        targetId: id,
        metadata: { role: roleCode },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: { user_id: id, role: roleCode, revoked: true } };
    }
  );
}
