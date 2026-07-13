// Procurement engine — PRD Phase 3 / TECHNICAL_DESIGN §10.2.
//
// Done (financial-safety bar): supplier master + purchase orders with
// state machine (draft → submit → approved → partially_received →
// fully_received | cancelled) + 3-way matching against existing inventory
// GRN (over-receipt blocked; qty_received auto-bumped per PO line).
//
// Deferred (not bugs, scoping):
//   • Multi-step approval workflow + approver matrix (currently single-step
//     approve gated by procurement.po.approve permission).
//   • Supplier scoring / on-time delivery rate.
//   • Purchase requisitions (pre-PO).
//   • Supplier-invoice document distinct from the GRN journal — current GRN
//     journal posts directly to AP, which is correct accounting; the invoice
//     document is for matching/dispute and adds no journal events.
//   • PO change orders + revisions (cancel-and-rewrite works today).

import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerSupplierRoutes } from './internal/suppliers.js';
import { registerPurchaseOrderRoutes } from './internal/purchase-orders.js';
import { requireEngine } from '../../plugins/engine.js';

export const procurementEngine = {
  id: 'procurement' as const,
  name: 'Procurement',
  dependsOn: ['master', 'inventory', 'finance'] as readonly string[],
  async register(fastify: FastifyInstance) {
    fastify.addHook('preHandler', requireEngine('procurement'));
    await fastify.register(registerSupplierRoutes);
    await fastify.register(registerPurchaseOrderRoutes);
  },
  async provision(_db: NodePgDatabase, _tenantId: string) {
    /* no default seeds — tenants build their own supplier master */
  }
} as const;
