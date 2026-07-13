import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { tenantEngineConfig } from '@kasiros/db';
import type { EngineId } from '@kasiros/contracts';

// `getConfig` reads a single config key for an engine; falls back to the supplied
// default if no row exists. Caller is responsible for shape validation (each
// engine declares a Zod schema for its config keys in its index.ts).
export async function getConfig<T>(
  db: NodePgDatabase,
  tenantId: string,
  engineId: EngineId,
  key: string,
  defaultValue: T
): Promise<T> {
  const [row] = await db
    .select()
    .from(tenantEngineConfig)
    .where(
      and(
        eq(tenantEngineConfig.tenantId, tenantId),
        eq(tenantEngineConfig.engineId, engineId),
        eq(tenantEngineConfig.key, key)
      )
    )
    .limit(1);
  return (row?.value ?? defaultValue) as T;
}

export async function setConfig(
  db: NodePgDatabase,
  tenantId: string,
  engineId: EngineId,
  key: string,
  value: unknown,
  actorId?: string
): Promise<void> {
  await db
    .insert(tenantEngineConfig)
    .values({
      tenantId,
      engineId,
      key,
      value: value as object,
      updatedBy: actorId
    })
    .onConflictDoUpdate({
      target: [tenantEngineConfig.tenantId, tenantEngineConfig.engineId, tenantEngineConfig.key],
      set: { value: value as object, updatedAt: new Date(), updatedBy: actorId }
    });
}
