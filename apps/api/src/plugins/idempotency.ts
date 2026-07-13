import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { idempotencyRecords } from '@kasiros/db';
import { fail, ERROR_CODES } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    idempotencyKey?: string;
    idempotencyRequestHash?: Buffer;
    idempotencyReplay?: { status: number; body: unknown };
  }
}

function hashRequest(method: string, url: string, body: unknown): Buffer {
  const bodyStr = body === undefined ? '' : JSON.stringify(body);
  return createHash('sha256').update(`${method}:${url}:${bodyStr}`).digest();
}

// Per TECHNICAL_DESIGN §4.3: state-mutating endpoints must carry an Idempotency-Key.
// (tenant_id, key) is the idempotency PK. Replays with the same hash return the cached
// response. Replays with a different hash → 409 idempotency_key_conflict.
const idempotencyPluginImpl: FastifyPluginAsync = async (fastify) => {
  fastify.decorateRequest('idempotencyKey', undefined);
  fastify.decorateRequest('idempotencyRequestHash', undefined);
  fastify.decorateRequest('idempotencyReplay', undefined);

  fastify.addHook('preHandler', async (request, reply) => {
    if (!['POST', 'PATCH', 'DELETE'].includes(request.method)) {
      return;
    }
    // Auth routes have their own idempotency (token tables are single-use)
    // and run before any tenant context exists, so they can't store in the
    // tenant-scoped idempotency_records table.
    if (request.routerPath?.startsWith('/v1/auth/')) {
      return;
    }
    // Platform routes are cross-tenant (no `request.tenantId`) and the
    // idempotency_records table is tenant-scoped. Each platform write that
    // actually needs replay protection guards itself (e.g. role grant uses
    // ON CONFLICT). Skip the middleware here.
    if (request.routerPath?.startsWith('/v1/platform/')) {
      return;
    }

    const key = request.headers['idempotency-key'];
    if (!key || typeof key !== 'string' || key.trim().length === 0) {
      return fail(reply, ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED, 'Idempotency-Key header is required');
    }
    request.idempotencyKey = key;
    request.idempotencyRequestHash = hashRequest(request.method, request.url, request.body);

    const existing = await request.db
      .select()
      .from(idempotencyRecords)
      .where(
        and(
          eq(idempotencyRecords.tenantId, request.tenantId),
          eq(idempotencyRecords.key, key)
        )
      )
      .limit(1);

    if (existing.length === 0) return;

    const row = existing[0];
    if (!row.requestHash.equals(request.idempotencyRequestHash)) {
      return fail(
        reply,
        ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT,
        'Idempotency-Key reused with a different request payload'
      );
    }

    request.idempotencyReplay = { status: row.responseStatus, body: row.responseBody };
    return reply.status(row.responseStatus).send(row.responseBody);
  });

  fastify.addHook('onSend', async (request, reply, payload) => {
    if (!request.idempotencyKey || !request.idempotencyRequestHash || request.idempotencyReplay) {
      return payload;
    }
    if (reply.statusCode >= 500) {
      return payload;
    }

    let body: unknown;
    if (typeof payload === 'string') {
      try {
        body = JSON.parse(payload);
      } catch {
        body = payload;
      }
    } else {
      body = payload;
    }

    await request.db
      .insert(idempotencyRecords)
      .values({
        tenantId: request.tenantId,
        key: request.idempotencyKey,
        requestHash: request.idempotencyRequestHash,
        responseStatus: reply.statusCode,
        responseBody: body as object,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      })
      .onConflictDoNothing({ target: [idempotencyRecords.tenantId, idempotencyRecords.key] });

    return payload;
  });
};

export const idempotencyPlugin = fp(idempotencyPluginImpl, { name: 'idempotency' });
