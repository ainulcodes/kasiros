import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import {
  tenantSubscription,
  tenantEngineGrant
} from '@kasiros/db';
import {
  ENGINES,
  ENGINE_IDS,
  PLAN_GRANTS,
  type EngineId
} from '@kasiros/contracts';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { provisionTenant } from '../../../lib/engineRegistry.js';

// /v1/admin/subscription + /v1/admin/engines — let an OWNER inspect and toggle
// the SaaS entitlement model that was set up at onboarding.

export async function registerSubscriptionRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/subscription',
    { preHandler: requirePermission('tenant.read') },
    async (request, reply) => {
      const [sub] = await request.db
        .select()
        .from(tenantSubscription)
        .where(eq(tenantSubscription.tenantId, request.tenantId))
        .limit(1);
      if (!sub) return fail(reply, ERROR_CODES.NOT_FOUND, 'No subscription');
      return { data: sub };
    }
  );

  // PATCH /subscription { plan_id } — switch plan. Calls provisionTenant() which
  // upserts the new plan + grants the new plan's engine bundle. We also disable
  // engines that aren't in the new plan so downgrades take effect.
  fastify.patch(
    '/subscription',
    { preHandler: requirePermission('tenant.write') },
    async (request, reply) => {
      const body = request.body as { plan_id?: 'starter' | 'pro' | 'enterprise' | 'custom' };
      const planId = body?.plan_id;
      if (!planId || !PLAN_GRANTS[planId]) {
        return fail(reply, ERROR_CODES.VALIDATION, 'plan_id must be starter|pro|enterprise|custom');
      }

      // Apply provisioner: upsert subscription + grant new engines.
      await provisionTenant(request.db, { tenantId: request.tenantId, planId });

      // Disable any engines NOT in the new plan (downgrade semantics — D2 in
      // ARCHITECTURE.md is currently 'immediate revoke'; revisit later for
      // grace periods).
      const planEngines = new Set(PLAN_GRANTS[planId]);
      await request.db.execute(sql`
        UPDATE tenant_engine_grant
           SET status = 'disabled', disabled_at = now()
         WHERE tenant_id = ${request.tenantId}
           AND status = 'active'
           AND engine_id NOT IN (${sql.join(
             [...planEngines].map((id) => sql`${id}`),
             sql`, `
           )})
      `);

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'tenant.subscription.update',
        resourceType: 'tenant_subscription',
        resourceId: request.tenantId,
        diff: { after: { plan_id: planId } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      const [sub] = await request.db
        .select()
        .from(tenantSubscription)
        .where(eq(tenantSubscription.tenantId, request.tenantId))
        .limit(1);
      return { data: sub };
    }
  );

  fastify.get(
    '/engines',
    { preHandler: requirePermission('tenant.read') },
    async (request) => {
      const grantRows = await request.db
        .select()
        .from(tenantEngineGrant)
        .where(eq(tenantEngineGrant.tenantId, request.tenantId));
      const byId = new Map(grantRows.map((g) => [g.engineId, g]));

      const data = ENGINE_IDS.map((id) => {
        const meta = ENGINES[id];
        const grant = byId.get(id);
        return {
          id,
          name: meta.name,
          depends_on: meta.dependsOn,
          side_car: meta.sideCar,
          default_plan: meta.defaultPlan,
          status: grant?.status ?? 'not_granted',
          enabled_at: grant?.enabledAt ?? null,
          disabled_at: grant?.disabledAt ?? null,
          config: grant?.config ?? {}
        };
      });
      return { data };
    }
  );

  fastify.post(
    '/engines/:engineId/enable',
    { preHandler: requirePermission('tenant.write') },
    async (request, reply) => {
      const { engineId } = request.params as { engineId: string };
      if (!(ENGINE_IDS as readonly string[]).includes(engineId)) {
        return fail(reply, ERROR_CODES.VALIDATION, `unknown engine: ${engineId}`);
      }

      // Auto-enable transitive dependencies — disabling 'master' shouldn't strand
      // 'inventory' the next time you re-enable it.
      const meta = ENGINES[engineId as EngineId];
      const enableSet = new Set<EngineId>([engineId as EngineId]);
      function visit(id: EngineId) {
        for (const d of ENGINES[id].dependsOn) {
          if (!enableSet.has(d)) {
            enableSet.add(d);
            visit(d);
          }
        }
      }
      visit(engineId as EngineId);

      for (const eid of enableSet) {
        await request.db.execute(sql`
          INSERT INTO tenant_engine_grant (tenant_id, engine_id, status)
          VALUES (${request.tenantId}, ${eid}, 'active')
          ON CONFLICT (tenant_id, engine_id) DO UPDATE
            SET status = 'active', disabled_at = NULL
        `);
      }

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'tenant.engine.enable',
        resourceType: 'tenant_engine_grant',
        resourceId: engineId,
        diff: { after: { enabled: [...enableSet] } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(200).send({
        data: { enabled: [...enableSet], requested: engineId, depended_on: meta.dependsOn }
      });
    }
  );

  fastify.post(
    '/engines/:engineId/disable',
    { preHandler: requirePermission('tenant.write') },
    async (request, reply) => {
      const { engineId } = request.params as { engineId: string };
      if (!(ENGINE_IDS as readonly string[]).includes(engineId)) {
        return fail(reply, ERROR_CODES.VALIDATION, `unknown engine: ${engineId}`);
      }
      if (engineId === 'admin') {
        return fail(reply, ERROR_CODES.VALIDATION, 'admin engine cannot be disabled');
      }

      // Reject if any active engine depends on this one.
      const dependents = (ENGINE_IDS as readonly EngineId[]).filter((id) =>
        ENGINES[id].dependsOn.includes(engineId as EngineId)
      );
      if (dependents.length > 0) {
        const activeDependents = await request.db
          .select({ id: tenantEngineGrant.engineId })
          .from(tenantEngineGrant)
          .where(
            and(
              eq(tenantEngineGrant.tenantId, request.tenantId),
              eq(tenantEngineGrant.status, 'active'),
              sql`${tenantEngineGrant.engineId} IN (${sql.join(
                dependents.map((d) => sql`${d}`),
                sql`, `
              )})`
            )
          );
        if (activeDependents.length > 0) {
          return fail(
            reply,
            ERROR_CODES.VALIDATION,
            `cannot disable: ${activeDependents.map((d) => d.id).join(', ')} depend on it`,
            { dependents: activeDependents.map((d) => d.id) }
          );
        }
      }

      await request.db
        .update(tenantEngineGrant)
        .set({ status: 'disabled', disabledAt: new Date() })
        .where(
          and(
            eq(tenantEngineGrant.tenantId, request.tenantId),
            eq(tenantEngineGrant.engineId, engineId)
          )
        );

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: request.user!.rol[0] ?? 'UNKNOWN',
        action: 'tenant.engine.disable',
        resourceType: 'tenant_engine_grant',
        resourceId: engineId,
        diff: { after: { status: 'disabled' } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return { data: { engine_id: engineId, status: 'disabled' } };
    }
  );
}
