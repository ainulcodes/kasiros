import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { tenantSubscription, tenants, db } from '@kasiros/db';
import { ENGINES, type EngineId, permissions } from '@kasiros/contracts';

// GET /v1/admin/me/capabilities — what the calling user can do RIGHT NOW.
// Used by the Next.js shell to render conditional nav and gate routes.
//
// Returns: { tenant, plan, user (id, roles, outlets), engines: [...] } where
// each engine row lists `permissions` the current roles unlock.

export async function registerMeRoutes(fastify: FastifyInstance) {
  fastify.get('/capabilities', async (request, reply) => {
    if (!request.user || !request.tenantId) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'no auth' } });
    }
    if (request.isBootstrap) {
      return reply.status(409).send({
        error: {
          code: 'BOOTSTRAP_REQUIRED',
          message: 'Bootstrap the tenant via POST /v1/admin/tenants first.'
        }
      });
    }

    const [sub] = await request.db
      .select()
      .from(tenantSubscription)
      .where(eq(tenantSubscription.tenantId, request.tenantId))
      .limit(1);

    const activeEngines = request.activeEngines ?? new Set<EngineId>();
    const userRoles = request.user.rol;

    // Map permission-code prefixes to the engine they belong to. Most engines
    // own their own prefix (master.*, pos.*, hr.*, finance.*, procurement.*),
    // but the admin engine owns the `tenant.*` perms — they weren't named
    // `admin.tenant.*` and renaming would touch every requirePermission call
    // site. This whitelist keeps the prefix→engine mapping honest.
    const EXTRA_PREFIXES: Partial<Record<string, readonly string[]>> = {
      admin: ['tenant.']
    };

    // For each active engine, list the permissions the user's roles unlock.
    const engines = [...activeEngines].map((id) => {
      const meta = ENGINES[id];
      const allowedPrefixes = [`${id}.`, ...(EXTRA_PREFIXES[id] ?? [])];
      const perms = (Object.entries(permissions) as [string, readonly string[]][])
        .filter(([key]) => allowedPrefixes.some((p) => key.startsWith(p)))
        .filter(([, roles]) => userRoles.some((r) => roles.includes(r)))
        .map(([key]) => key);
      return {
        id,
        name: meta?.name ?? id,
        side_car: meta?.sideCar ?? false,
        permissions: perms
      };
    });

    // Tenant status snapshot — capabilities include this so the web can show
    // a suspension banner even when the user is technically allowed in.
    const [tenant] = await request.db
      .select({ status: tenants.status, suspendReason: tenants.suspendReason })
      .from(tenants)
      .where(eq(tenants.id, request.tenantId))
      .limit(1);

    return {
      tenant: {
        id: request.tenantId,
        status: tenant?.status ?? 'active',
        suspend_reason: tenant?.suspendReason ?? null
      },
      plan: sub
        ? { id: sub.planId, status: sub.status, current_period_end: sub.currentPeriodEnd }
        : null,
      user: {
        id: request.dbUserId,
        external_id: request.user.sub,
        roles: userRoles,
        outlets: request.user.out,
        platform_roles: request.platformRoles ?? []      // SaaS layer hint for the UI
      },
      engines
    };
  });

  // ── GET /v1/admin/me/account-status ──────────────────────────────────
  // Available even during suspension (see tenantSuspension plugin allowlist).
  // Returns just enough info for the UI to render the suspension banner +
  // contact details. No tenant data leaks.
  fastify.get('/account-status', async (request, reply) => {
    if (!request.user || !request.tenantId) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'no auth' } });
    }
    // Use the global pool because RLS would refuse this read if the tenant is
    // archived (suspension doesn't change RLS, only the guard) — safer to be
    // explicit. Returns one row for the JWT's tid.
    const result = await db.execute<{
      id: string; name: string; status: string; suspend_reason: string | null;
      suspended_at: string | null;
    }>(sql`
      SELECT id, name, status, suspend_reason, suspended_at::text AS suspended_at
      FROM tenants WHERE id = ${request.tenantId} LIMIT 1
    `);
    const row = (result as { rows?: {
      id: string; name: string; status: string; suspend_reason: string | null;
      suspended_at: string | null;
    }[] }).rows?.[0];
    if (!row) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'tenant not found' } });
    return {
      data: {
        tenant_id: row.id,
        tenant_name: row.name,
        status: row.status,
        suspend_reason: row.suspend_reason,
        suspended_at: row.suspended_at,
        support_email: process.env.SUPPORT_EMAIL ?? 'support@kasiros.local'
      }
    };
  });
}
