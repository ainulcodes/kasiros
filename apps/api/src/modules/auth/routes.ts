import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import {
  authUsers,
  passwordResetTokens,
  emailVerificationTokens,
  loginAttempts,
  db
} from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../lib/errors.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { getMailer } from '../../lib/mailer.js';

// Self-hosted email + password auth.
//
// All routes are PUBLIC — they bypass the auth/tenant/idempotency plugins
// (see app.ts skip-list keyed on `/v1/auth/`). They use the global pool-backed
// `db` because they aren't tenant-scoped (auth_user is global) and don't need
// to ride the per-request transaction.
//
// Anti-enumeration: signup + password-reset/request + email/resend all return
// the SAME 204 regardless of whether the email exists. Login returns the
// same generic "invalid credentials" message for "no such user" + "wrong
// password" so brute-forcing can't distinguish.

const PASSWORD_MIN_LENGTH = 8;
const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const RESET_TOKEN_TTL_SECONDS = 60 * 60;             // 1 hour
const VERIFY_TOKEN_TTL_SECONDS = 24 * 60 * 60;       // 24 hours
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_WINDOW_SECONDS = 15 * 60;              // 15 min sliding window

function sha256(input: string): Buffer {
  return createHash('sha256').update(input).digest();
}

function randomToken(): string {
  // 32 bytes → 64 hex chars. Plenty of entropy; URL-safe.
  return randomBytes(32).toString('base64url');
}

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed.includes('@') || trimmed.length < 3 || trimmed.length > 254) return null;
  return trimmed;
}

function validPassword(pw: unknown): pw is string {
  return typeof pw === 'string' && pw.length >= PASSWORD_MIN_LENGTH && pw.length <= 200;
}

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'http://localhost:3001';

async function mintAccessToken(
  userId: string,
  tenantId: string,
  roles: string[] = [],
  platformRoles: string[] = []
): Promise<string> {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  return await new SignJWT({
    sub: userId,
    tid: tenantId,
    rol: roles,
    out: [],
    plt: platformRoles                // platform-role codes; advisory like `rol`
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ACCESS_TOKEN_TTL_SECONDS)
    .sign(new TextEncoder().encode(secret));
}

async function platformRolesForUser(userId: string): Promise<string[]> {
  // Same SECURITY DEFINER pattern as tenantsForUser — kasiros_app is
  // NOBYPASSRLS and the platform_user_role table has no tenant scope.
  const result = await db.execute<{ role_code: string }>(
    sql`SELECT role_code FROM platform_roles_for_user(${userId})`
  );
  const rows = (result as { rows?: { role_code: string }[] }).rows ?? [];
  return rows.map((r) => r.role_code);
}

async function recordLoginAttempt(
  email: string | null,
  ip: string | undefined,
  ua: string | undefined,
  succeeded: boolean
): Promise<void> {
  try {
    await db.insert(loginAttempts).values({
      email: email ?? undefined,
      ip: ip ?? undefined,
      userAgent: ua ?? undefined,
      succeeded
    });
  } catch {
    /* best-effort logging — never block login on attempt-log failure */
  }
}

async function recentFailedCount(email: string): Promise<number> {
  const since = new Date(Date.now() - LOCKOUT_WINDOW_SECONDS * 1000);
  const result = await db.execute<{ n: string }>(sql`
    SELECT COUNT(*)::text AS n
    FROM login_attempt
    WHERE email = ${email}
      AND succeeded = false
      AND attempted_at >= ${since.toISOString()}
  `);
  return Number((result as { rows: { n: string }[] }).rows?.[0]?.n ?? 0);
}

async function tenantsForUser(userId: string) {
  // Return distinct tenants the user belongs to with their display name and
  // roles. tenant_user is keyed (tenant_id, external_id); external_id holds
  // the auth_user.id.
  //
  // We call the SECURITY DEFINER helper auth_tenants_for_user(text) because
  // kasiros_app is NOBYPASSRLS and this lookup runs BEFORE any tenant scope
  // is set on the connection. See migration 0029.
  const result = await db.execute<{ tenant_id: string; tenant_name: string; role: string | null }>(
    sql`SELECT tenant_id, tenant_name, role FROM auth_tenants_for_user(${userId})`
  );
  const rows = (result as { rows: { tenant_id: string; tenant_name: string; role: string | null }[] }).rows ?? [];
  const byTenant = new Map<string, { name: string; roles: string[] }>();
  for (const r of rows) {
    if (!byTenant.has(r.tenant_id)) byTenant.set(r.tenant_id, { name: r.tenant_name, roles: [] });
    if (r.role) byTenant.get(r.tenant_id)!.roles.push(r.role);
  }
  return Array.from(byTenant.entries()).map(([tenantId, info]) => ({
    tenantId,
    name: info.name,
    roles: info.roles
  }));
}

export async function registerAuthRoutes(fastify: FastifyInstance) {
  // ── POST /v1/auth/signup ────────────────────────────────────────────
  fastify.post('/signup', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { email?: unknown; password?: unknown; display_name?: unknown };
    const email = normalizeEmail(body?.email);
    if (!email || !validPassword(body?.password)) {
      return fail(reply, ERROR_CODES.VALIDATION,
        'email + password (>= 8 chars) required');
    }

    // Anti-enumeration: ALWAYS return 204. If the email is taken we silently
    // skip (the existing user gets nothing); if it's fresh we create + send.
    const [existing] = await db
      .select({ id: authUsers.id })
      .from(authUsers)
      .where(eq(authUsers.email, email))
      .limit(1);
    if (existing) {
      return reply.status(204).send();
    }

    const passwordHash = await hashPassword(body.password as string);
    const [created] = await db
      .insert(authUsers)
      .values({
        email,
        passwordHash,
        displayName: typeof body.display_name === 'string' ? body.display_name.slice(0, 100) : null
      })
      .returning();

    const token = randomToken();
    const tokenHash = sha256(token);
    await db.insert(emailVerificationTokens).values({
      tokenHash,
      authUserId: created.id,
      expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_SECONDS * 1000)
    });

    const verifyUrl = `${APP_BASE_URL}/auth/verify-email?token=${token}`;
    await getMailer().send({
      to: email,
      subject: 'Welcome to KasirOS — verify your email',
      text:
        `Hi,\n\nYou (or someone using your email) signed up for KasirOS.\n` +
        `Verify your email by visiting:\n\n  ${verifyUrl}\n\n` +
        `This link expires in 24 hours. If this wasn't you, ignore this email.\n`
    });

    return reply.status(204).send();
  });

  // ── POST /v1/auth/login ─────────────────────────────────────────────
  fastify.post('/login', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { email?: unknown; password?: unknown; tenant_id?: unknown };
    const email = normalizeEmail(body?.email);
    if (!email || typeof body?.password !== 'string') {
      return fail(reply, ERROR_CODES.VALIDATION, 'email + password required');
    }

    // Per-account lockout: too many recent failures = 423.
    if (await recentFailedCount(email) >= LOCKOUT_THRESHOLD) {
      await recordLoginAttempt(email, request.ip, request.headers['user-agent'], false);
      return reply.status(423).send({
        error: { code: 'LOCKED', message: 'account temporarily locked after repeated failures' }
      });
    }

    const [user] = await db
      .select()
      .from(authUsers)
      .where(eq(authUsers.email, email))
      .limit(1);

    // Constant-ish time: verify against a dummy hash even when the user
    // doesn't exist, to flatten the timing signal.
    const passwordOk = user
      ? await verifyPassword(body.password as string, user.passwordHash)
      : await verifyPassword(body.password as string,
          'scrypt$N=32768,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');

    if (!user || !passwordOk || user.status !== 'active') {
      await recordLoginAttempt(email, request.ip, request.headers['user-agent'], false);
      return reply.status(401).send({
        error: { code: 'UNAUTHORIZED', message: 'invalid credentials' }
      });
    }

    // Resolve tenants + platform roles. A user might be platform-only (no
    // tenant memberships) — that's a valid state for KasirOS staff.
    const [tenants, platformRoles] = await Promise.all([
      tenantsForUser(user.id),
      platformRolesForUser(user.id)
    ]);
    const tenantPick = typeof body.tenant_id === 'string' && body.tenant_id.trim()
      ? body.tenant_id.trim()
      : null;
    let activeTenantId: string;
    let roles: string[] = [];
    if (tenants.length === 0) {
      // Two sub-cases:
      //  (a) Pure platform admin — no tenants, but has platform_roles.
      //  (b) New signup — no tenants, no platform_roles → bootstrap a tenant.
      if (platformRoles.length > 0) {
        // Platform-only user. tid stays empty; the JWT still has plt.
        activeTenantId = '';
        roles = [];
      } else {
        // No tenants yet → mint a fresh tenant id. The JWT carries it as `tid`;
        // when the user posts /v1/admin/tenants in the onboarding flow, that
        // endpoint uses request.tenantId verbatim, so the freshly-created
        // tenant gets THIS id. We also stamp rol=['OWNER'] on the JWT so the
        // bootstrap call passes the tenant.write permission gate; subsequent
        // logins read roles from tenant_user_role (the authoritative source).
        activeTenantId = `T_${newId()}`;
        roles = ['OWNER'];
      }
    } else {
      const found = tenantPick
        ? tenants.find((t) => t.tenantId === tenantPick)
        : tenants[0];
      if (tenantPick && !found) {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'user is not a member of that tenant' }
        });
      }
      activeTenantId = found!.tenantId;
      roles = found!.roles;
    }

    const token = await mintAccessToken(user.id, activeTenantId, roles, platformRoles);

    await db
      .update(authUsers)
      .set({ lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null })
      .where(eq(authUsers.id, user.id));
    await recordLoginAttempt(email, request.ip, request.headers['user-agent'], true);

    return reply.send({
      data: {
        token,
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: user.id,
          email: user.email,
          display_name: user.displayName,
          email_verified: !!user.emailVerifiedAt
        },
        tenants,
        active_tenant_id: activeTenantId,
        platform_roles: platformRoles,
        needs_bootstrap: tenants.length === 0 && platformRoles.length === 0
      }
    });
  });

  // ── POST /v1/auth/switch-tenant ─────────────────────────────────────
  // Lets a logged-in user pivot to a different tenant they're a member of
  // without re-entering their password. Validates the current JWT, looks up
  // the user's tenant memberships, and mints a fresh JWT for the target.
  fastify.post('/switch-tenant', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { tenant_id?: unknown };
    const targetTenantId = typeof body?.tenant_id === 'string' ? body.tenant_id.trim() : '';
    if (!targetTenantId) {
      return fail(reply, ERROR_CODES.VALIDATION, 'tenant_id required');
    }

    const authz = request.headers.authorization;
    if (!authz?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Bearer token required' } });
    }
    const rawToken = authz.slice('Bearer '.length).trim();

    // Verify with the same HS256 secret the auth plugin uses.
    let payload: JWTPayload;
    try {
      const secret = process.env.JWT_SECRET;
      if (!secret) throw new Error('JWT_SECRET not configured');
      const v = await jwtVerify(rawToken, new TextEncoder().encode(secret));
      payload = v.payload;
    } catch {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'invalid token' } });
    }

    const userId = String(payload.sub ?? '');
    if (!userId) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'invalid token (no sub)' } });
    }

    // Make sure the user actually belongs to the target tenant.
    const memberships = await tenantsForUser(userId);
    const target = memberships.find((t) => t.tenantId === targetTenantId);
    if (!target) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'user is not a member of that tenant' }
      });
    }

    const platformRoles = await platformRolesForUser(userId);
    const newToken = await mintAccessToken(userId, targetTenantId, target.roles, platformRoles);
    return reply.send({
      data: {
        token: newToken,
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        active_tenant_id: targetTenantId,
        active_tenant_name: target.name,
        roles: target.roles
      }
    });
  });

  // ── POST /v1/auth/password-reset/request ────────────────────────────
  fastify.post('/password-reset/request', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { email?: unknown };
    const email = normalizeEmail(body?.email);
    // Always 204 — never leak whether the email exists.
    if (!email) {
      return reply.status(204).send();
    }
    const [user] = await db
      .select({ id: authUsers.id })
      .from(authUsers)
      .where(eq(authUsers.email, email))
      .limit(1);
    if (user) {
      const token = randomToken();
      await db.insert(passwordResetTokens).values({
        tokenHash: sha256(token),
        authUserId: user.id,
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_SECONDS * 1000)
      });
      const url = `${APP_BASE_URL}/auth/reset-password?token=${token}`;
      await getMailer().send({
        to: email,
        subject: 'KasirOS — reset your password',
        text:
          `A password reset was requested for your KasirOS account.\n\n` +
          `Reset link (expires in 1 hour):\n\n  ${url}\n\n` +
          `If you didn't request this, ignore this email and the link will expire on its own.\n`
      });
    }
    return reply.status(204).send();
  });

  // ── POST /v1/auth/password-reset/confirm ────────────────────────────
  fastify.post('/password-reset/confirm', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { token?: unknown; password?: unknown };
    if (typeof body?.token !== 'string' || !validPassword(body?.password)) {
      return fail(reply, ERROR_CODES.VALIDATION, 'token + password (>= 8 chars) required');
    }
    const hash = sha256(body.token);
    const [row] = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, hash),
          gt(passwordResetTokens.expiresAt, new Date())
        )
      )
      .limit(1);
    if (!row || row.usedAt) {
      return reply.status(400).send({
        error: { code: 'VALIDATION', message: 'invalid or expired reset token' }
      });
    }

    const passwordHash = await hashPassword(body.password as string);
    await db.update(authUsers).set({ passwordHash, updatedAt: new Date() })
      .where(eq(authUsers.id, row.authUserId));
    await db.update(passwordResetTokens).set({ usedAt: new Date() })
      .where(eq(passwordResetTokens.tokenHash, hash));
    return reply.status(204).send();
  });

  // ── POST /v1/auth/email/verify ──────────────────────────────────────
  fastify.post('/email/verify', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { token?: unknown };
    if (typeof body?.token !== 'string') {
      return fail(reply, ERROR_CODES.VALIDATION, 'token required');
    }
    const hash = sha256(body.token);
    const [row] = await db
      .select()
      .from(emailVerificationTokens)
      .where(
        and(
          eq(emailVerificationTokens.tokenHash, hash),
          gt(emailVerificationTokens.expiresAt, new Date())
        )
      )
      .limit(1);
    if (!row || row.usedAt) {
      return reply.status(400).send({
        error: { code: 'VALIDATION', message: 'invalid or expired verification token' }
      });
    }
    await db.update(authUsers).set({ emailVerifiedAt: new Date() })
      .where(eq(authUsers.id, row.authUserId));
    await db.update(emailVerificationTokens).set({ usedAt: new Date() })
      .where(eq(emailVerificationTokens.tokenHash, hash));
    return reply.status(204).send();
  });

  // ── POST /v1/auth/email/resend ──────────────────────────────────────
  fastify.post('/email/resend', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { email?: unknown };
    const email = normalizeEmail(body?.email);
    if (!email) return reply.status(204).send();
    const [user] = await db
      .select()
      .from(authUsers)
      .where(eq(authUsers.email, email))
      .limit(1);
    if (user && !user.emailVerifiedAt) {
      const token = randomToken();
      await db.insert(emailVerificationTokens).values({
        tokenHash: sha256(token),
        authUserId: user.id,
        expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_SECONDS * 1000)
      });
      const url = `${APP_BASE_URL}/auth/verify-email?token=${token}`;
      await getMailer().send({
        to: email,
        subject: 'KasirOS — verify your email',
        text: `Verify your email by visiting:\n\n  ${url}\n\nLink expires in 24 hours.\n`
      });
    }
    return reply.status(204).send();
  });

  // Silence unused (kept for potential future timing-safe extension).
  void timingSafeEqual;
}
