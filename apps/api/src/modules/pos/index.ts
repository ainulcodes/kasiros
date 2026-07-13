import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerOutletRoutes } from './internal/outlets.js';
import { registerShiftRoutes } from './internal/shifts.js';
import { registerCommitRoutes } from './internal/commit.js';
import { registerRefundRoutes } from './internal/refund.js';
import { registerVoidRoutes } from './internal/void.js';
import { registerKdsRoutes } from './internal/kds.js';
import { registerTableRoutes } from './internal/tables.js';
import { registerSyncRoutes } from './internal/sync.js';
import { registerTransactionReadRoutes } from './internal/transactions.js';
import { registerSalesReportRoutes } from './internal/reports.js';
import { requireEngine } from '../../plugins/engine.js';

// ─── Scope: POS Core is complete at the FINANCIAL-SAFETY bar ────────────────
//
// Done: outlets · shifts (open/close/cash-movements/Z-report) ·
// transactions:commit (atomic create+pay+close, split payment, service charge,
// discount, customer attach with NPWP) · refund · void (reverses journal +
// stock + KDS atomically) · KDS list+transitions · sync replay-by-client_id ·
// sales report · **dine-in tables + order_session** (seat → commit txns →
// release flow, table state machine).
//
// Deliberately DEFERRED — not gaps, a scoping decision (see TECHNICAL_DESIGN
// §6.5). Do NOT treat these as bugs; revisit only when prioritized:
//   • Dine-in sub-features: reserve / cancel-reserve (#10), move session
//     between tables (#11), merge sessions (#12), split-bill within a session
//     (#13), visual table_layout. Core seat/release/commit works.
//   • Incremental tx flow #14–22 (open tab, add-items-over-time, payment legs,
//     async QRIS/e-wallet confirm) — collapsed into :commit on purpose.
//   • Hold orders #29–32 · KDS stations + bump/recall + WebSocket #33–37.
//   • Offline-first sync §6.8: /sync/operations·snapshot·changes, conflict
//     resolution, client IndexedDB outbox. Only client_id replay exists today.
//   • Receipt send/reprint #27–28 · §6.10 pre-allocated receipt blocks
//     (current per-(outlet,day) counter races under concurrent device commits).
//
// One line: financially correct, basic dine-in flow, NOT offline-first.

export const posEngine = {
  id: 'pos' as const,
  name: 'POS Core',
  dependsOn: ['master'] as readonly string[],
  async register(fastify: FastifyInstance) {
    fastify.addHook('preHandler', requireEngine('pos'));
    await fastify.register(registerOutletRoutes);
    await fastify.register(registerShiftRoutes);
    await fastify.register(registerCommitRoutes);
    await fastify.register(registerTransactionReadRoutes);
    await fastify.register(registerRefundRoutes);
    await fastify.register(registerVoidRoutes);
    await fastify.register(registerKdsRoutes);
    await fastify.register(registerTableRoutes);
    await fastify.register(registerSyncRoutes);
    await fastify.register(registerSalesReportRoutes);
  },
  async provision(_db: NodePgDatabase, _tenantId: string) {
    /* no default seeds — tenants build their own outlets */
  }
} as const;
