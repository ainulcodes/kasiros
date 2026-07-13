import fp from 'fastify-plugin';
import { and, eq } from 'drizzle-orm';
import { tenantUser, tenantUserRole, tenantUserOutletScope } from '@kasiros/db';

declare module 'fastify' {
  interface FastifyRequest {
    // Once `userResolution` runs, request.user.rol is the DB-backed source of truth.
    // The bootstrap path (POST /v1/admin/tenants) is the only request that may run
    // with `dbUserId === undefined` and JWT-derived roles still in `request.user`.
    dbUserId?: string;
    dbUserOutlets?: ReadonlySet<string>;
    isBootstrap?: boolean;
  }
}

// userResolution looks up the caller in `tenant_user`; if found, the DB roles
// + outlet scopes overwrite whatever was in the JWT. If not found, the request
// is flagged `isBootstrap` — only the tenant-bootstrap endpoint should accept it.
export const userResolutionPlugin = fp(
  async (fastify) => {
    fastify.decorateRequest('dbUserId', undefined);
    fastify.decorateRequest('dbUserOutlets', undefined);
    fastify.decorateRequest('isBootstrap', false);

    fastify.addHook('preHandler', async (request) => {
      if (!request.user || !request.tenantId || !request.db) return;

      const externalId = request.user.sub;
      const [user] = await request.db
        .select()
        .from(tenantUser)
        .where(and(eq(tenantUser.tenantId, request.tenantId), eq(tenantUser.externalId, externalId)))
        .limit(1);

      if (!user) {
        // No DB user yet — first call from this identity. Only the bootstrap path
        // (POST /v1/admin/tenants) will tolerate this; everything else fails its
        // requirePermission check because we don't trust JWT roles in steady state.
        request.isBootstrap = true;
        return;
      }

      if (user.status !== 'active') {
        // Disabled or invited-but-not-yet-active: clear all authority. JWT roles
        // are ignored — empty rol array fails every requirePermission check.
        request.user.rol = [];
        request.user.out = [];
        request.dbUserOutlets = new Set();
        request.isBootstrap = false;
        return;
      }

      request.dbUserId = user.id;

      const roles = await request.db
        .select({ role: tenantUserRole.role })
        .from(tenantUserRole)
        .where(eq(tenantUserRole.tenantUserId, user.id));
      request.user.rol = roles.map((r) => r.role);

      const outlets = await request.db
        .select({ outletId: tenantUserOutletScope.outletId })
        .from(tenantUserOutletScope)
        .where(eq(tenantUserOutletScope.tenantUserId, user.id));
      request.dbUserOutlets = new Set(outlets.map((o) => o.outletId));
      request.user.out = [...request.dbUserOutlets];
    });
  },
  { name: 'user-resolution' }
);
