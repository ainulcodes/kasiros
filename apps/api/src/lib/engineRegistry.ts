// Engine registry (ARCHITECTURE.md Gap E).
//
// Imports each engine module's public manifest. Used by:
//   - shell (app.ts) to mount routes
//   - provisioner pipeline to seed default data on tenant create / engine enable
//   - requireEngine() to know which engine owns a given route

import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { ENGINE_IDS, PLAN_GRANTS, type EngineId } from '@kasiros/contracts';
import { adminEngine } from '../modules/admin/index.js';
import { masterEngine } from '../modules/master/index.js';
import { inventoryEngine } from '../modules/inventory/index.js';
import { posEngine } from '../modules/pos/index.js';
import { financeEngine } from '../modules/finance/index.js';
import { procurementEngine } from '../modules/procurement/index.js';
import { hrEngine } from '../modules/hr/index.js';

export type EngineManifest = {
  id: EngineId;
  name: string;
  dependsOn: readonly EngineId[];
  register(fastify: FastifyInstance): Promise<void>;
  provision(db: NodePgDatabase, tenantId: string): Promise<void>;
};

// `as` cast: the literal tuple types from each engine's `id: 'foo' as const`
// don't widen to the EngineId union without it.
const REGISTRY = new Map<EngineId, EngineManifest>([
  [adminEngine.id,     adminEngine as unknown as EngineManifest],
  [masterEngine.id,    masterEngine as unknown as EngineManifest],
  [inventoryEngine.id, inventoryEngine as unknown as EngineManifest],
  [posEngine.id,       posEngine as unknown as EngineManifest],
  [financeEngine.id,   financeEngine as unknown as EngineManifest],
  [procurementEngine.id, procurementEngine as unknown as EngineManifest],
  [hrEngine.id,        hrEngine as unknown as EngineManifest]
]);

export function getEngineManifest(id: EngineId): EngineManifest | undefined {
  return REGISTRY.get(id);
}

export function listEngineManifests(): readonly EngineManifest[] {
  return [...REGISTRY.values()];
}

// `provisionTenant` upserts the subscription row + per-engine grants and runs each
// engine's `provision()` hook in dependency order. Callers pass the request's
// per-tx `db` so all writes share the same Postgres transaction (and thus the
// same `app.tenant_id` setting and RLS context).
//
// Idempotent: re-running is a no-op for grants and engine provisioners.
export type ProvisionOptions = {
  tenantId: string;
  planId?: 'starter' | 'pro' | 'enterprise' | 'custom';
  extraGrants?: readonly EngineId[];
};

export async function provisionTenant(db: NodePgDatabase, opts: ProvisionOptions): Promise<void> {
  const planId = opts.planId ?? 'starter';
  const grants = new Set<EngineId>([
    ...PLAN_GRANTS[planId],
    ...(opts.extraGrants ?? [])
  ]);

  // Upsert subscription
  await db.execute(sql`
    INSERT INTO tenant_subscription (tenant_id, plan_id)
    VALUES (${opts.tenantId}, ${planId})
    ON CONFLICT (tenant_id) DO UPDATE
      SET plan_id = EXCLUDED.plan_id,
          updated_at = now()
  `);

  // Upsert each engine grant
  for (const engineId of grants) {
    await db.execute(sql`
      INSERT INTO tenant_engine_grant (tenant_id, engine_id, status)
      VALUES (${opts.tenantId}, ${engineId}, 'active')
      ON CONFLICT (tenant_id, engine_id) DO UPDATE
        SET status = 'active',
            disabled_at = NULL
    `);
  }

  // Run per-engine provisioners in dependency order. Each hook participates in
  // the same transaction so a failure rolls everything back.
  const ordered = orderByDependencies(Array.from(grants));
  for (const engineId of ordered) {
    const manifest = getEngineManifest(engineId);
    if (!manifest) continue; // declared in PLAN_GRANTS but not yet implemented
    await manifest.provision(db, opts.tenantId);
  }
}

function orderByDependencies(ids: readonly EngineId[]): EngineId[] {
  const visited = new Set<EngineId>();
  const result: EngineId[] = [];
  function visit(id: EngineId) {
    if (visited.has(id)) return;
    visited.add(id);
    const m = getEngineManifest(id);
    if (m) for (const d of m.dependsOn) visit(d);
    result.push(id);
  }
  for (const id of ids) visit(id);
  return result;
}

export async function readActiveEngineIds(
  db: NodePgDatabase,
  tenantId: string
): Promise<Set<EngineId>> {
  const rows = await db.execute<{ engine_id: string }>(sql`
    SELECT engine_id FROM tenant_engine_grant
    WHERE tenant_id = ${tenantId} AND status = 'active'
  `);
  const out = new Set<EngineId>();
  for (const r of rows.rows ?? []) {
    if ((ENGINE_IDS as readonly string[]).includes(r.engine_id)) {
      out.add(r.engine_id as EngineId);
    }
  }
  return out;
}

export async function shutdownRegistry() {
  // No persistent resources to clean up after the refactor — provisioner uses the
  // caller's per-request connection. Kept as a hook for future cleanup needs.
}
