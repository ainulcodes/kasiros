// Master Barang engine — public API.
//
// Per ARCHITECTURE.md Gap B/E: each engine module exposes only this index.ts.
// Cross-engine code may import the manifest, the route registrar, and the
// declared event names; nothing else (`internal/` is off-limits — enforced by
// ESLint `no-restricted-imports`).

import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerProductRoutes } from './internal/products.js';
import { registerHierarchyRoutes } from './internal/hierarchy.js';
import { registerUnitTaxRoutes } from './internal/units_tax.js';
import { registerVariantRoutes } from './internal/variants.js';
import { registerCustomerRoutes } from './internal/customers.js';
import { provisionMasterDefaults } from './internal/provision.js';
import { requireEngine } from '../../plugins/engine.js';

export const masterEngine = {
  id: 'master' as const,
  name: 'Master Barang',
  dependsOn: [] as readonly string[],
  async register(fastify: FastifyInstance) {
    fastify.addHook('preHandler', requireEngine('master'));
    await fastify.register(registerProductRoutes, { prefix: '/products' });
    await fastify.register(registerHierarchyRoutes);
    await fastify.register(registerUnitTaxRoutes);
    await fastify.register(registerVariantRoutes);
    await fastify.register(registerCustomerRoutes);
  },
  async provision(db: NodePgDatabase, tenantId: string) {
    await provisionMasterDefaults(db, tenantId);
  }
} as const;

// Domain events this engine emits. The typed catalog in packages/contracts/events.ts
// is the source of truth for payload shape; this list is just an inventory.
export const masterEvents = ['master.product.created'] as const;
