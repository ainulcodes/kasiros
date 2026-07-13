import fp from 'fastify-plugin';
import type { preHandlerHookHandler } from 'fastify';
import { sql } from 'drizzle-orm';
import { type EngineId } from '@kasiros/contracts';
import { fail, ERROR_CODES } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    activeEngines?: ReadonlySet<EngineId>;
  }
}

// `enginesPlugin` loads the active engine grants for the request's tenant once,
// caches in request scope. Cheap with the per-request tx already open.
export const enginesPlugin = fp(
  async (fastify) => {
    fastify.decorateRequest('activeEngines', undefined as unknown as ReadonlySet<EngineId>);

    fastify.addHook('preHandler', async (request) => {
      if (!request.tenantId || !request.db) return;
      const rows = await request.db.execute<{ engine_id: string }>(sql`
        SELECT engine_id FROM tenant_engine_grant
        WHERE tenant_id = ${request.tenantId} AND status = 'active'
      `);
      request.activeEngines = new Set(rows.rows?.map((r) => r.engine_id as EngineId) ?? []);
    });
  },
  { name: 'engines' }
);

// `requireEngine('master')` — preHandler that 403s with ENGINE_NOT_ENTITLED if the
// tenant does not have an active grant. The 'admin' engine is always allowed
// (it's the platform surface; tenants don't buy it).
export function requireEngine(id: EngineId): preHandlerHookHandler {
  return async (request, reply) => {
    if (id === 'admin') return;
    const set = request.activeEngines ?? new Set<EngineId>();
    if (!set.has(id)) {
      return fail(reply, ERROR_CODES.ENGINE_NOT_ENTITLED, `Engine '${id}' is not enabled for this tenant`, {
        engine: id
      });
    }
  };
}
