import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import IORedis from 'ioredis';
import type { FastifyRequest } from 'fastify';

// TECHNICAL_DESIGN §4.7 — token bucket in Redis, scoped by `(tenant_id, user_id, route_class)`.
//
// Defaults: 200 req/min/user. Route classes ("auth", "pos", "reports", "media") tighten or
// loosen via per-route config:
//
//   fastify.post('/path', {
//     config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
//     preHandler: ...
//   }, handler);
//
// The plugin runs early in the lifecycle so anonymous traffic is also limited (keyed by IP
// when no JWT context is available yet).

function keyFor(req: FastifyRequest): string {
  const cls =
    ((req.routeOptions?.config as { rateLimit?: { class?: string } } | undefined)?.rateLimit?.class) ?? 'default';
  const tenant = req.tenantId || req.ip;
  const sub = req.user?.sub ?? '_';
  return `rl:${cls}:${tenant}:${sub}`;
}

export const rateLimitPlugin = fp(
  async (fastify) => {
    const redis = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false
    });

    await fastify.register(rateLimit, {
      redis,
      max: 200,
      timeWindow: '1 minute',
      // If Redis is unreachable in dev, don't 500 every request — fall through.
      skipOnError: true,
      keyGenerator: keyFor,
      addHeaders: {
        'x-ratelimit-limit': true,
        'x-ratelimit-remaining': true,
        'x-ratelimit-reset': true,
        'retry-after': true
      },
      errorResponseBuilder: (_req, ctx) => ({
        error: {
          code: 'RATE_LIMITED',
          message: `Too many requests. Retry in ${ctx.after}.`,
          details: { retry_after_seconds: Math.ceil(ctx.ttl / 1000) }
        }
      })
    });

    fastify.addHook('onClose', async () => {
      await redis.quit();
    });
  },
  { name: 'rate-limit' }
);
