import type { preHandlerHookHandler } from 'fastify';
import { type Permission, roleHasPermission } from '@kasiros/contracts';
import { fail, ERROR_CODES } from '../lib/errors.js';

// Per TECHNICAL_DESIGN §4.1 / ARCHITECTURE.md D4: AuthZ checks roles loaded from
// `tenant_user_role` (via the userResolution plugin), not from the JWT. The
// exception is the bootstrap path: a request whose JWT identity has no
// `tenant_user` row yet may use JWT roles, but only on the explicitly-flagged
// `allowBootstrap: true` permission check.
export type RequirePermissionOptions = {
  allowBootstrap?: boolean;
};

export function requirePermission(
  permission: Permission,
  opts: RequirePermissionOptions = {}
): preHandlerHookHandler {
  return async (request, reply) => {
    if (request.isBootstrap && !opts.allowBootstrap) {
      return fail(reply, ERROR_CODES.FORBIDDEN, 'No user record for this tenant', {
        hint: 'Bootstrap the tenant via POST /v1/admin/tenants first.'
      });
    }
    const roles = request.user?.rol ?? [];
    if (roles.length === 0) {
      // Post-bootstrap with no roles → user is disabled or roles were revoked.
      // Authenticated but not authorized: 403, not 401.
      return fail(reply, ERROR_CODES.FORBIDDEN, 'No active roles for this user', {
        hint: 'User may be disabled or all roles were revoked.'
      });
    }
    const ok = roles.some((role) => roleHasPermission(role, permission));
    if (!ok) {
      return fail(reply, ERROR_CODES.FORBIDDEN, `Missing permission: ${permission}`, {
        permission,
        roles
      });
    }
  };
}
