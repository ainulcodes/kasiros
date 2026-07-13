import fp from 'fastify-plugin';
import type { FastifyPluginAsync, preHandlerHookHandler } from 'fastify';
import { sql } from 'drizzle-orm';
import { db } from '@kasiros/db';
import {
  type PlatformPermission,
  platformRoleHasPermission
} from '@kasiros/contracts';
import { fail, ERROR_CODES } from '../lib/errors.js';

// Platform auth runs as a thin layer ON TOP of the existing JWT auth plugin.
// The base plugin sets request.user (sub / tid / rol / out). We add platform
// roles by:
//   1. Reading the `plt` claim from the JWT (advisory — fast path).
//   2. Re-confirming against `platform_user_role` on every request (truth).
//
// Same posture as the tenant auth: JWT is a hint, DB is the source of truth.
// A platform role revoked at 10:00 takes effect on the very next request.

declare module 'fastify' {
  interface FastifyRequest {
    platformRoles?: string[];
  }
}

const platformAuthPluginImpl: FastifyPluginAsync = async (fastify) => {
  fastify.decorateRequest('platformRoles', undefined);

  fastify.addHook('preHandler', async (request) => {
    if (!request.user) return;
    // Don't pay the DB cost for non-platform routes. The /v1/platform/* surface
    // does its own `requirePlatformPermission` check which re-reads from DB.
    if (!request.routerPath?.startsWith('/v1/platform/')) {
      // Outside the platform surface we still want the roles available for
      // capabilities responses + suspension allowlist. Read once per request
      // from JWT claim (still authoritative-on-DB inside the platform plugin).
      const plt = Array.isArray((request.user as unknown as Record<string, unknown>)?.plt)
        ? ((request.user as unknown as Record<string, unknown>).plt as string[])
        : [];
      request.platformRoles = plt.filter((r): r is string => typeof r === 'string');
      return;
    }

    const userId = request.user.sub;
    const result = await db.execute<{ role_code: string }>(
      sql`SELECT role_code FROM platform_roles_for_user(${userId})`
    );
    const rows = (result as { rows?: { role_code: string }[] }).rows ?? [];
    request.platformRoles = rows.map((r) => r.role_code);
  });
};

export const platformAuthPlugin = fp(platformAuthPluginImpl, {
  name: 'platform-auth',
  dependencies: ['auth']
});

// requirePlatformPermission — same shape as requirePermission, applied to
// /v1/platform/* routes only.
export function requirePlatformPermission(
  permission: PlatformPermission
): preHandlerHookHandler {
  return async (request, reply) => {
    if (!request.user) {
      return fail(reply, ERROR_CODES.UNAUTHORIZED, 'Unauthorized');
    }
    const roles = request.platformRoles ?? [];
    if (roles.length === 0) {
      return fail(reply, ERROR_CODES.FORBIDDEN, 'No platform access', {
        hint: 'This user has no platform role. Contact a PLATFORM_OWNER for access.'
      });
    }
    const ok = roles.some((role) => platformRoleHasPermission(role, permission));
    if (!ok) {
      return fail(reply, ERROR_CODES.FORBIDDEN, `Missing platform permission: ${permission}`, {
        permission,
        platform_roles: roles
      });
    }
  };
}
