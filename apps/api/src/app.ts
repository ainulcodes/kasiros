import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { rateLimitPlugin } from './plugins/rateLimit.js';
import { authPlugin } from './plugins/auth.js';
import { tenantPlugin } from './plugins/tenant.js';
import { dbPlugin, dbCommitPlugin } from './plugins/db.js';
import { idempotencyPlugin } from './plugins/idempotency.js';
import { enginesPlugin } from './plugins/engine.js';
import { userResolutionPlugin } from './plugins/userResolution.js';
import { platformAuthPlugin } from './plugins/platformAuth.js';
import { tenantSuspensionPlugin } from './plugins/tenantSuspension.js';
import { listEngineManifests, shutdownRegistry } from './lib/engineRegistry.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { LogPublisher } from './lib/publisher.js';
import { startRelay } from './lib/relay.js';

export type BuildOptions = {
  // Vitest sets this so tests don't fight a running Redis.
  disableRateLimit?: boolean;
  // Tests don't want a background timer ticking.
  disableRelay?: boolean;
};

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const server = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

  // CORS — in dev, reflect any origin (handy for docker + host access). In
  // prod, restrict to the comma-separated list in CORS_ORIGINS (e.g. the
  // Vercel deployment URL). Set on Fly with:
  //   fly secrets set CORS_ORIGINS=https://kasiros.vercel.app,https://kasiros.example.com
  const corsOrigins = process.env.CORS_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean);
  await server.register(cors, {
    origin: corsOrigins && corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true
  });
  await server.register(helmet);
  if (!opts.disableRateLimit && process.env.RATE_LIMIT_DISABLED !== 'true') {
    await server.register(rateLimitPlugin);
  }
  await server.register(authPlugin);
  await server.register(tenantPlugin);
  await server.register(dbPlugin);
  // userResolution must run AFTER db so it can read tenant_user; AFTER tenant so
  // app.tenant_id is set; BEFORE permissions/engines/idempotency since they
  // consume the resolved roles.
  await server.register(userResolutionPlugin);
  // Platform roles + suspension check. Both run BEFORE engines so that engine
  // routes can rely on `request.platformRoles` + don't execute when the tenant
  // is suspended.
  await server.register(platformAuthPlugin);
  await server.register(tenantSuspensionPlugin);
  await server.register(idempotencyPlugin);
  await server.register(enginesPlugin);

  // Self-hosted auth — public, no JWT required to call. Mounts at /v1/auth/*.
  // The auth + idempotency plugins skip this prefix.
  await server.register(registerAuthRoutes, { prefix: '/v1/auth' });

  // Platform Management — SaaS-level cross-tenant routes. Not an engine
  // (engines are per-tenant entitlements); this is staff-side.
  const { registerPlatformRoutes } = await import('./modules/platform/index.js');
  const { registerPlatformDocsRoutes } = await import('./modules/platform/docs.js');
  await server.register(registerPlatformRoutes, { prefix: '/v1/platform' });
  await server.register(registerPlatformDocsRoutes, { prefix: '/v1/platform/docs' });

  // Engines mount under /v1/<engine>/*. The registry is the source of truth.
  for (const manifest of listEngineManifests()) {
    const prefix = manifest.id === 'admin' ? '/v1/admin' : `/v1/${manifest.id}`;
    await server.register(manifest.register, { prefix });
  }

  // dbCommitPlugin must be registered LAST so its onSend (COMMIT) fires after every
  // other plugin's writes inside the request transaction.
  await server.register(dbCommitPlugin);

  server.get('/health', async () => ({ status: 'ok' }));

  if (!opts.disableRelay && process.env.RELAY_DISABLED !== 'true') {
    const relay = startRelay({
      publisher: new LogPublisher(server.log),
      log: server.log
    });
    server.addHook('onClose', async () => {
      await relay.stop();
    });
  }

  server.addHook('onClose', async () => {
    await shutdownRegistry();
  });

  return server;
}
