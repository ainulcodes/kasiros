import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { db } from '@kasiros/db';

// Tenant-suspension guard.
//
// When `tenants.status='suspended'` or `'archived'`, every engine route returns
// 403 TENANT_SUSPENDED. The narrow allowlist below stays available so the user
// can read the suspension notice + contact support.
//
// Posture: we accept the small cost of one round-trip per request because the
// check needs the freshest possible state — a payment cleared 30 seconds ago
// should unblock the tenant. Could be cached behind a short TTL if it ever
// shows in a hot profile.

const ALLOWED_DURING_SUSPENSION = [
  '/health',
  '/v1/auth/',                       // login / signup / verify / password reset
  '/v1/admin/me/capabilities',       // capabilities still includes the suspension flag
  '/v1/admin/me/account-status',     // returns the suspension reason + contact details
  '/v1/platform/'                    // platform admins still operate during suspension
] as const;

function isAllowed(path: string | undefined): boolean {
  if (!path) return false;
  return ALLOWED_DURING_SUSPENSION.some((p) =>
    p.endsWith('/') ? path.startsWith(p) : path === p
  );
}

const plugin: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', async (request, reply) => {
    if (!request.user || !request.tenantId) return;       // no tenant context
    if (isAllowed(request.routerPath)) return;
    if (request.isBootstrap) return;                        // bootstrapping a fresh tenant

    const result = await db.execute<{ status: string; suspend_reason: string | null }>(sql`
      SELECT status, suspend_reason FROM tenants WHERE id = ${request.tenantId} LIMIT 1
    `);
    const row = (result as { rows?: { status: string; suspend_reason: string | null }[] }).rows?.[0];
    if (!row) return;

    if (row.status === 'suspended' || row.status === 'archived') {
      return reply.status(403).send({
        error: {
          code: 'TENANT_SUSPENDED',
          message: row.status === 'archived'
            ? 'This workspace has been archived'
            : 'This workspace has been suspended',
          details: {
            status: row.status,
            reason: row.suspend_reason,
            // The web layer maps this to a suspension banner + support link.
            allowed_paths: ALLOWED_DURING_SUSPENSION
          }
        }
      });
    }
  });
};

export const tenantSuspensionPlugin = fp(plugin, {
  name: 'tenant-suspension',
  dependencies: ['auth', 'tenant']
});
