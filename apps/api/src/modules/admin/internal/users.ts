import type { FastifyInstance } from 'fastify';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import {
  tenantUser,
  tenantUserRole,
  tenantUserOutletScope,
  authUsers,
  passwordResetTokens,
  db
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { ROLES } from '@kasiros/contracts';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { hashPassword } from '../../../lib/password.js';
import { getMailer } from '../../../lib/mailer.js';

// /v1/admin/users — owner/admin manages who can access the tenant.
//
// Two creation paths:
//   1. Invite by email — caller supplies email + password (auth_user created
//      simultaneously). This is the primary OWNER flow.
//   2. Attach existing identity — caller supplies external_id (the auth_user.id
//      for someone who already has an account). Used by the multi-tenant
//      "invite an existing user to this workspace too" path.

const PASSWORD_MIN_LENGTH = 8;
const RESET_TOKEN_TTL_SECONDS = 60 * 60;
const APP_BASE_URL = process.env.APP_BASE_URL ?? 'http://localhost:3001';

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed.includes('@') || trimmed.length < 3 || trimmed.length > 254) return null;
  return trimmed;
}

function validPassword(pw: unknown): pw is string {
  return typeof pw === 'string' && pw.length >= PASSWORD_MIN_LENGTH && pw.length <= 200;
}

function uniqRoles(roles: string[]): string[] {
  return Array.from(new Set(roles));
}

function validateRoles(roles: unknown): { ok: true; roles: string[] } | { ok: false; invalid: string[] } {
  if (!Array.isArray(roles) || roles.length === 0) return { ok: false, invalid: [] };
  const stringRoles = roles.filter((r): r is string => typeof r === 'string');
  const invalid = stringRoles.filter((r) => !(ROLES as readonly string[]).includes(r));
  if (invalid.length > 0 || stringRoles.length !== roles.length) {
    return { ok: false, invalid };
  }
  return { ok: true, roles: uniqRoles(stringRoles) };
}

export async function registerUserRoutes(fastify: FastifyInstance) {
  // ── GET / ──────────────────────────────────────────────────────────
  fastify.get('/', { preHandler: requirePermission('tenant.read') }, async (request) => {
    const users = await request.db
      .select()
      .from(tenantUser)
      .where(eq(tenantUser.tenantId, request.tenantId));
    if (users.length === 0) return { data: [] };

    const userIds = users.map((u) => u.id);
    const roleRows = await request.db
      .select()
      .from(tenantUserRole)
      .where(inArray(tenantUserRole.tenantUserId, userIds));
    const outletRows = await request.db
      .select()
      .from(tenantUserOutletScope)
      .where(inArray(tenantUserOutletScope.tenantUserId, userIds));

    const data = users.map((u) => ({
      id: u.id,
      email: u.email,
      display_name: u.displayName,
      external_id: u.externalId,
      status: u.status,
      last_login_at: u.lastLoginAt,
      created_at: u.createdAt,
      roles: roleRows.filter((r) => r.tenantUserId === u.id).map((r) => r.role),
      outlets: outletRows.filter((o) => o.tenantUserId === u.id).map((o) => o.outletId)
    }));
    return { data };
  });

  // ── POST / — create a tenant user, optionally creating the auth account
  //
  // Body shapes:
  //   { mode: 'invite',  email, password, display_name?, roles, outlets? }
  //   { mode: 'attach',  external_id, email?, display_name?, roles, outlets? }
  //
  // For backwards compatibility, if `mode` is omitted but `external_id` is
  // present we treat it as 'attach'; if `password` is present we treat it as
  // 'invite'. ──────────────────────────────────────────────────────────
  fastify.post('/', { preHandler: requirePermission('tenant.write') }, async (request, reply) => {
    const body = request.body as {
      mode?: 'invite' | 'attach';
      external_id?: unknown;
      email?: unknown;
      password?: unknown;
      display_name?: unknown;
      roles?: unknown;
      outlets?: unknown;
    };

    const rolesCheck = validateRoles(body?.roles);
    if (!rolesCheck.ok) {
      return fail(reply, ERROR_CODES.VALIDATION,
        rolesCheck.invalid.length > 0 ? 'unknown roles' : 'at least one role is required',
        { invalid: rolesCheck.invalid, allowed: ROLES });
    }
    const roles = rolesCheck.roles;
    const outletIds = Array.isArray(body.outlets)
      ? body.outlets.filter((o): o is string => typeof o === 'string')
      : [];
    const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : null;

    // Choose the mode.
    const mode: 'invite' | 'attach' = body.mode
      ? body.mode
      : typeof body.password === 'string' && body.password.length > 0
        ? 'invite'
        : 'attach';

    let externalId: string;
    let userEmail: string | null;

    if (mode === 'invite') {
      const normalized = normalizeEmail(body.email);
      if (!normalized) return fail(reply, ERROR_CODES.VALIDATION, 'valid email required');
      if (!validPassword(body.password)) {
        return fail(reply, ERROR_CODES.VALIDATION,
          `password must be ${PASSWORD_MIN_LENGTH}..200 chars`);
      }

      // Email must not already have an auth account. The auth_user table is
      // global (tenant-agnostic) so we check via the unscoped pooled `db`.
      const existingResult = await db.execute<{ id: string }>(sql`
        SELECT id FROM auth_user WHERE email = ${normalized} LIMIT 1
      `);
      if ((existingResult as { rows?: { id: string }[] }).rows?.[0]) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'an auth account with this email already exists — use mode=attach with the user\'s external_id instead');
      }

      const passwordHash = await hashPassword(body.password as string);
      const [authRow] = await db
        .insert(authUsers)
        .values({
          email: normalized,
          passwordHash,
          displayName: displayName ?? normalized.split('@')[0],
          emailVerifiedAt: new Date()   // operator-invited → trusted
        })
        .returning();
      externalId = authRow.id;
      userEmail = normalized;
    } else {
      // attach mode
      if (typeof body.external_id !== 'string' || !body.external_id.trim()) {
        return fail(reply, ERROR_CODES.VALIDATION, 'external_id is required in attach mode');
      }
      externalId = body.external_id.trim();
      userEmail = typeof body.email === 'string' ? normalizeEmail(body.email) : null;
    }

    // Identity-layer mutual exclusion: never let a platform admin become a
    // tenant member. Two audit trails, two identities — never the same human
    // wearing both hats. To migrate a platform admin to a tenant, revoke
    // their platform roles first.
    const platformCheck = await db.execute<{ count: string }>(sql`
      SELECT COUNT(*)::text AS count FROM platform_user_role WHERE user_id = ${externalId}
    `);
    const platformCount = Number(
      (platformCheck as { rows?: { count: string }[] }).rows?.[0]?.count ?? '0'
    );
    if (platformCount > 0) {
      return fail(reply, ERROR_CODES.VALIDATION,
        'this auth user already holds a platform role — platform identities are strictly separate from tenant memberships. Revoke their platform roles first.');
    }

    // Already a member of THIS tenant?
    const [dupe] = await request.db
      .select({ id: tenantUser.id })
      .from(tenantUser)
      .where(
        and(eq(tenantUser.tenantId, request.tenantId), eq(tenantUser.externalId, externalId))
      )
      .limit(1);
    if (dupe) {
      return fail(reply, ERROR_CODES.VALIDATION,
        'this user is already a member of the tenant');
    }

    const userId = newId();
    await request.db.insert(tenantUser).values({
      id: userId,
      tenantId: request.tenantId,
      externalId,
      email: userEmail,
      displayName,
      status: 'active',
      invitedBy: request.dbUserId
    });

    for (const role of roles) {
      await request.db.insert(tenantUserRole).values({
        tenantId: request.tenantId,
        tenantUserId: userId,
        role
      });
    }
    for (const outletId of outletIds) {
      await request.db.insert(tenantUserOutletScope).values({
        tenantId: request.tenantId,
        tenantUserId: userId,
        outletId
      });
    }

    await recordAudit(request.db, request.tenantId, {
      actorId: request.user!.sub,
      actorRole: request.user!.rol[0] ?? 'UNKNOWN',
      action: 'tenant.user.create',
      resourceType: 'tenant_user',
      resourceId: userId,
      diff: { after: { mode, external_id: externalId, email: userEmail, roles, outlets: outletIds } },
      ip: request.ip,
      userAgent: request.headers['user-agent']
    });

    return reply.status(201).send({
      data: {
        id: userId,
        external_id: externalId,
        email: userEmail,
        display_name: displayName,
        roles,
        outlets: outletIds,
        status: 'active'
      }
    });
  });

  // ── PATCH /:id — update display_name, email, roles, outlet scopes ──
  fastify.patch('/:id', { preHandler: requirePermission('tenant.write') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      display_name?: unknown;
      email?: unknown;
      roles?: unknown;
      outlets?: unknown;
    };

    const [existing] = await request.db
      .select()
      .from(tenantUser)
      .where(and(eq(tenantUser.id, id), eq(tenantUser.tenantId, request.tenantId)))
      .limit(1);
    if (!existing) return fail(reply, ERROR_CODES.NOT_FOUND, 'User not found');

    // Surface-level changes.
    const patch: { displayName?: string | null; email?: string | null } = {};
    if (body.display_name !== undefined) {
      patch.displayName = typeof body.display_name === 'string'
        ? body.display_name.trim() || null
        : null;
    }
    if (body.email !== undefined) {
      if (body.email === null || body.email === '') {
        patch.email = null;
      } else {
        const normalized = normalizeEmail(body.email);
        if (!normalized) return fail(reply, ERROR_CODES.VALIDATION, 'invalid email');
        patch.email = normalized;
      }
    }
    if (Object.keys(patch).length > 0) {
      await request.db.update(tenantUser).set(patch).where(eq(tenantUser.id, id));
    }

    // Self-edit guard: if the caller is editing themselves AND `roles` is
    // present, refuse to strip OWNER (would lock the tenant out).
    const isSelf = existing.externalId === request.user!.sub;

    let newRoles: string[] | null = null;
    if (body.roles !== undefined) {
      const check = validateRoles(body.roles);
      if (!check.ok) {
        return fail(reply, ERROR_CODES.VALIDATION,
          check.invalid.length > 0 ? 'unknown roles' : 'at least one role is required',
          { invalid: check.invalid, allowed: ROLES });
      }
      newRoles = check.roles;
      if (isSelf && !newRoles.includes('OWNER')) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'cannot remove OWNER from your own account — ask another OWNER to do it');
      }
      await request.db
        .delete(tenantUserRole)
        .where(eq(tenantUserRole.tenantUserId, id));
      if (newRoles.length > 0) {
        await request.db.insert(tenantUserRole).values(
          newRoles.map((role) => ({
            tenantId: request.tenantId,
            tenantUserId: id,
            role
          }))
        );
      }
    }

    let newOutlets: string[] | null = null;
    if (body.outlets !== undefined) {
      newOutlets = Array.isArray(body.outlets)
        ? body.outlets.filter((o): o is string => typeof o === 'string')
        : [];
      await request.db
        .delete(tenantUserOutletScope)
        .where(eq(tenantUserOutletScope.tenantUserId, id));
      if (newOutlets.length > 0) {
        await request.db.insert(tenantUserOutletScope).values(
          newOutlets.map((outletId) => ({
            tenantId: request.tenantId,
            tenantUserId: id,
            outletId
          }))
        );
      }
    }

    await recordAudit(request.db, request.tenantId, {
      actorId: request.user!.sub,
      actorRole: request.user!.rol[0] ?? 'UNKNOWN',
      action: 'tenant.user.update',
      resourceType: 'tenant_user',
      resourceId: id,
      diff: {
        before: {
          email: existing.email,
          display_name: existing.displayName
        },
        after: {
          email: patch.email,
          display_name: patch.displayName,
          roles: newRoles,
          outlets: newOutlets
        }
      },
      ip: request.ip,
      userAgent: request.headers['user-agent']
    });

    return { data: { id, updated: true } };
  });

  // ── POST /:id/enable — re-activate a disabled user ────────────────
  fastify.post('/:id/enable', { preHandler: requirePermission('tenant.write') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [updated] = await request.db
      .update(tenantUser)
      .set({ status: 'active' })
      .where(and(eq(tenantUser.id, id), eq(tenantUser.tenantId, request.tenantId)))
      .returning();
    if (!updated) return fail(reply, ERROR_CODES.NOT_FOUND, 'User not found');

    await recordAudit(request.db, request.tenantId, {
      actorId: request.user!.sub,
      actorRole: request.user!.rol[0] ?? 'UNKNOWN',
      action: 'tenant.user.enable',
      resourceType: 'tenant_user',
      resourceId: id,
      ip: request.ip,
      userAgent: request.headers['user-agent']
    });
    return { data: { id, status: 'active' } };
  });

  // ── POST /:id/reset-password — mint a one-time reset link for the operator
  //
  // Returns the link in the response so the OWNER can hand it to the user out
  // of band (since not every dev environment has SMTP wired). Also fires the
  // mailer so production deployments get the standard email.
  // ───────────────────────────────────────────────────────────────────
  fastify.post('/:id/reset-password', { preHandler: requirePermission('tenant.write') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [target] = await request.db
      .select()
      .from(tenantUser)
      .where(and(eq(tenantUser.id, id), eq(tenantUser.tenantId, request.tenantId)))
      .limit(1);
    if (!target) return fail(reply, ERROR_CODES.NOT_FOUND, 'User not found');

    // The target must have a row in auth_user — admin-initiated resets only
    // make sense for accounts we own the password for.
    const authRowResult = await db.execute<{ id: string; email: string }>(sql`
      SELECT id, email FROM auth_user WHERE id = ${target.externalId} LIMIT 1
    `);
    const authRow = (authRowResult as { rows?: { id: string; email: string }[] }).rows?.[0];
    if (!authRow) {
      return fail(reply, ERROR_CODES.VALIDATION,
        'this user has no auth_user row (they were attached by external_id without an invite) — invite them by email first');
    }

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(rawToken).digest();
    await db.insert(passwordResetTokens).values({
      tokenHash,
      authUserId: authRow.id,
      expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_SECONDS * 1000)
    });

    const resetUrl = `${APP_BASE_URL}/auth/reset-password?token=${rawToken}`;
    await getMailer().send({
      to: authRow.email,
      subject: 'KasirOS password reset (admin-initiated)',
      text:
        `Hi,\n\nYour KasirOS administrator initiated a password reset for your account.\n` +
        `Set a new password at:\n\n  ${resetUrl}\n\n` +
        `This link expires in 1 hour. If you didn't expect this, contact your administrator.\n`
    });

    await recordAudit(request.db, request.tenantId, {
      actorId: request.user!.sub,
      actorRole: request.user!.rol[0] ?? 'UNKNOWN',
      action: 'tenant.user.reset_password',
      resourceType: 'tenant_user',
      resourceId: id,
      ip: request.ip,
      userAgent: request.headers['user-agent']
    });

    return {
      data: {
        reset_url: resetUrl,
        expires_in_seconds: RESET_TOKEN_TTL_SECONDS,
        email: authRow.email
      }
    };
  });

  // ── DELETE /:id — disable (soft) ──────────────────────────────────
  fastify.delete('/:id', { preHandler: requirePermission('tenant.write') }, async (request, reply) => {
    const { id } = request.params as { id: string };

    // Guard: never disable yourself (you'd lock yourself out of the tenant).
    const [target] = await request.db
      .select()
      .from(tenantUser)
      .where(and(eq(tenantUser.id, id), eq(tenantUser.tenantId, request.tenantId)))
      .limit(1);
    if (!target) return fail(reply, ERROR_CODES.NOT_FOUND, 'User not found');
    if (target.externalId === request.user!.sub) {
      return fail(reply, ERROR_CODES.VALIDATION,
        'cannot disable your own account — ask another OWNER/ADMIN to do it');
    }

    const [updated] = await request.db
      .update(tenantUser)
      .set({ status: 'disabled' })
      .where(and(eq(tenantUser.id, id), eq(tenantUser.tenantId, request.tenantId)))
      .returning();

    await recordAudit(request.db, request.tenantId, {
      actorId: request.user!.sub,
      actorRole: request.user!.rol[0] ?? 'UNKNOWN',
      action: 'tenant.user.disable',
      resourceType: 'tenant_user',
      resourceId: id,
      ip: request.ip,
      userAgent: request.headers['user-agent']
    });

    return { data: { id, status: updated.status } };
  });

  // ── GET /roles ────────────────────────────────────────────────────
  // Surface the canonical role catalog so the web UI never drifts.
  fastify.get('/roles', { preHandler: requirePermission('tenant.read') }, async () => {
    return { data: ROLES };
  });
}
