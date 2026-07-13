import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { jwtVerify, type JWTPayload } from 'jose';

// Self-hosted HS256 JWT verification.
//
// KasirOS uses a single auth source: tokens minted by /v1/auth/login (or by
// the dev seed script) and signed with JWT_SECRET. No external IdP, no JWKS,
// no public-key rotation — the only key material we trust is JWT_SECRET, the
// same value the auth route uses to sign with.

export type AuthUser = {
  sub: string;
  tid: string;
  rol: string[];
  out: string[];
};

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

function normalizePayload(payload: JWTPayload): AuthUser {
  return {
    sub: String(payload.sub ?? ''),
    tid: String(payload.tid ?? ''),
    rol: Array.isArray(payload.rol) ? payload.rol.map(String) : [],
    out: Array.isArray(payload.out) ? payload.out.map(String) : []
  };
}

const authPluginImpl: FastifyPluginAsync = async (fastify) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required (set it in .env or the container env)');
  }
  const secretBytes = new TextEncoder().encode(secret);

  fastify.decorateRequest('user', undefined);

  fastify.addHook('preHandler', async (request, reply) => {
    if (request.routerPath === '/health') {
      return;
    }
    // Self-hosted auth lives under /v1/auth/* — these routes ARE the auth and
    // run before any JWT exists.
    if (request.routerPath?.startsWith('/v1/auth/')) {
      return;
    }

    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) {
      reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
      return;
    }

    const token = authorization.slice('Bearer '.length).trim();
    let payload: JWTPayload;
    try {
      const { payload: verifiedPayload } = await jwtVerify(token, secretBytes);
      payload = verifiedPayload;
    } catch (error) {
      request.log.warn({ err: error }, 'invalid jwt');
      reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
      return;
    }

    // `sub` is always required. `tid` is required for every tenant-scoped
    // route — but platform-only sessions (no active tenant) have tid=''. The
    // tenantPlugin will refuse tenant-scoped routes without a tid; routes
    // under /v1/platform/* don't care about tid at all.
    if (!payload.sub) {
      reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
      return;
    }

    request.user = normalizePayload(payload);
  });
};

export const authPlugin = fp(authPluginImpl, { name: 'auth' });
