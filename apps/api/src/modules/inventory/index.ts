// Inventory engine — public API.
// Mounted under /v1/inventory/*. Tenants on the 'pro' plan or higher get a grant.

import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerWarehouseRoutes } from './internal/warehouses.js';
import { registerIngredientRoutes } from './internal/ingredients.js';
import { registerStockRoutes } from './internal/movements.js';
import { registerRecipeRoutes } from './internal/recipes.js';
import { registerGoodsReceiptRoutes } from './internal/goods-receipts.js';
import { registerOpnameRoutes } from './internal/opname.js';
import { registerBatchRoutes } from './internal/batches.js';
import { requireEngine } from '../../plugins/engine.js';

export const inventoryEngine = {
  id: 'inventory' as const,
  name: 'Inventory',
  dependsOn: ['master'] as readonly string[],
  async register(fastify: FastifyInstance) {
    fastify.addHook('preHandler', requireEngine('inventory'));
    await fastify.register(registerWarehouseRoutes);
    await fastify.register(registerIngredientRoutes);
    await fastify.register(registerStockRoutes);
    await fastify.register(registerRecipeRoutes);
    await fastify.register(registerGoodsReceiptRoutes);
    await fastify.register(registerOpnameRoutes);
    await fastify.register(registerBatchRoutes);
  },
  // No default seed yet for Sprint 4; tenants build their own warehouse/ingredient
  // master. Sprint 8 may seed common Indonesian raw-material categories.
  async provision(_db: NodePgDatabase, _tenantId: string) {
    /* no-op */
  }
} as const;

export const inventoryEvents = [] as const;
