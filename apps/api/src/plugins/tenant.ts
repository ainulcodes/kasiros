import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    tenantId: string;
  }
}

// Per TECHNICAL_DESIGN §2.4: tenant ID comes ONLY from the verified JWT `tid` claim.
// Headers, query params, and request body are never trusted as a tenant source.
const tenantPluginImpl: FastifyPluginAsync = async (fastify) => {
  fastify.decorateRequest('tenantId', '');

  fastify.addHook('preHandler', async (request, reply) => {
    if (!request.user) {
      return;
    }
    // Platform-only sessions have tid=''. Routes under /v1/platform/* don't
    // need a tenant; routes under /v1/auth/* are skipped upstream. Every
    // other route requires a tenant claim.
    if (!request.user.tid) {
      if (request.routerPath?.startsWith('/v1/platform/')) {
        return;
      }
      reply.status(401).send({
        error: {
          code: 'NO_TENANT_CLAIM',
          message: 'This session has no active tenant — sign in to a tenant first'
        }
      });
      return;
    }
    request.tenantId = request.user.tid;
    request.log = request.log.child({ tenant_id: request.tenantId, actor_id: request.user.sub });
  });
};

export const tenantPlugin = fp(tenantPluginImpl, { name: 'tenant' });
