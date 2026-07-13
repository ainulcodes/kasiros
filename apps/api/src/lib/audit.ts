import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { newId } from '@kasiros/ids';
import { auditLog } from '@kasiros/db';

// `hash` is filled by the BEFORE INSERT trigger (`audit_log_chain_trg`); we pass
// a 32-byte zero placeholder to satisfy the NOT NULL constraint at insert time.
const HASH_PLACEHOLDER = Buffer.alloc(32);

export type AuditEntry = {
  actorId: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  diff?: Record<string, unknown> | null;
  ip?: string;
  userAgent?: string;
  outletId?: string;
};

// Caller must pass the per-request transactional `db` so the audit row participates
// in the same atomic unit as the domain write (§4.2).
export async function recordAudit(
  db: NodePgDatabase,
  tenantId: string,
  entry: AuditEntry
): Promise<void> {
  await db.insert(auditLog).values({
    id: newId(),
    tenantId,
    actorId: entry.actorId,
    actorRole: entry.actorRole,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    diff: entry.diff ?? null,
    ip: entry.ip ?? null,
    userAgent: entry.userAgent ?? null,
    outletId: entry.outletId ?? null,
    occurredAt: new Date(),
    prevHash: null,
    hash: HASH_PLACEHOLDER
  });
}
