// Admin engine — cross-engine platform surface (tenants, users, subscriptions).
// Mounted under /v1/admin/*. Not a "tenant-bought" engine; always present.

import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerTenantRoutes } from './internal/tenants.js';
import { registerUserRoutes } from './internal/users.js';
import { registerMeRoutes } from './internal/me.js';
import { registerSubscriptionRoutes } from './internal/subscription.js';

export const adminEngine = {
  id: 'admin' as const,
  name: 'Admin / Platform',
  dependsOn: [] as readonly string[],
  async register(fastify: FastifyInstance) {
    await fastify.register(registerTenantRoutes, { prefix: '/tenants' });
    await fastify.register(registerUserRoutes, { prefix: '/users' });
    await fastify.register(registerMeRoutes, { prefix: '/me' });
    await fastify.register(registerSubscriptionRoutes);
  },
  async provision(_db: NodePgDatabase, _tenantId: string) {
    // The admin surface IS the provisioner of other things; nothing to seed for itself.
  }
} as const;
