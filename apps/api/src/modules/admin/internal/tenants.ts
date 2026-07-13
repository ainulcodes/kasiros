import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { tenants, tenantUser, tenantUserRole } from '@kasiros/db';
import { newId } from '@kasiros/ids';
import { fail, ERROR_CODES } from '../../../lib/errors.js';
import { requirePermission } from '../../../plugins/permissions.js';
import { recordAudit } from '../../../lib/audit.js';
import { provisionTenant } from '../../../lib/engineRegistry.js';

export async function registerTenantRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: requirePermission('tenant.read') }, async (request) => {
    const list = await request.db.select().from(tenants).limit(50);
    return { data: list };
  });

  fastify.get('/:id', { preHandler: requirePermission('tenant.read') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [tenant] = await request.db.select().from(tenants).where(eq(tenants.id, id));
    if (!tenant) {
      return fail(reply, ERROR_CODES.NOT_FOUND, 'Tenant not found');
    }
    return { data: tenant };
  });

  // Self-provisioning bootstrap: caller creates their own tenant + becomes its
  // first OWNER user. This is the ONE endpoint that accepts JWT-derived roles
  // (allowBootstrap: true) — every subsequent request must pass userResolution.
  fastify.post(
    '/',
    { preHandler: requirePermission('tenant.write', { allowBootstrap: true }) },
    async (request, reply) => {
      const body = request.body as {
        name?: string;
        plan?: 'starter' | 'pro' | 'enterprise' | 'custom';
      };
      if (!body?.name || typeof body.name !== 'string') {
        return fail(reply, ERROR_CODES.VALIDATION, 'name is required');
      }

      // Don't allow re-bootstrapping an existing tenant.
      const [existing] = await request.db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, request.tenantId));
      if (existing) {
        return fail(reply, ERROR_CODES.VALIDATION, 'tenant already exists');
      }

      // Identity-layer mutual exclusion: platform admins cannot bootstrap a
      // tenant. To operate as a tenant, sign up a separate auth account.
      const platformCheck = await request.db.execute<{ count: string }>(sql`
        SELECT COUNT(*)::text AS count FROM platform_user_role WHERE user_id = ${request.user!.sub}
      `);
      const platformCount = Number(
        (platformCheck as { rows?: { count: string }[] }).rows?.[0]?.count ?? '0'
      );
      if (platformCount > 0) {
        return fail(reply, ERROR_CODES.VALIDATION,
          'this auth user holds platform roles — platform identities cannot bootstrap a tenant. Sign up a separate account.');
      }

      const [created] = await request.db
        .insert(tenants)
        .values({ id: request.tenantId, name: body.name })
        .returning();

      // Bootstrap OWNER: a tenant_user row + OWNER role for the JWT subject.
      const ownerUserId = newId();
      await request.db.insert(tenantUser).values({
        id: ownerUserId,
        tenantId: request.tenantId,
        externalId: request.user!.sub,
        displayName: 'Owner',
        status: 'active'
      });
      await request.db.insert(tenantUserRole).values({
        tenantId: request.tenantId,
        tenantUserId: ownerUserId,
        role: 'OWNER'
      });

      await provisionTenant(request.db, {
        tenantId: request.tenantId,
        planId: body.plan ?? 'starter'
      });

      await recordAudit(request.db, request.tenantId, {
        actorId: request.user!.sub,
        actorRole: 'OWNER',
        action: 'tenant.write',
        resourceType: 'tenant',
        resourceId: created.id,
        diff: { after: { name: created.name, plan: body.plan ?? 'starter' } },
        ip: request.ip,
        userAgent: request.headers['user-agent']
      });

      return reply.status(201).send({ data: created });
    }
  );
}
