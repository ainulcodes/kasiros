import { db, platformAuditLog } from '@kasiros/db';

// Append-only platform audit log. Every meaningful action a platform admin
// performs ends up here. The table is granted INSERT only (no UPDATE/DELETE
// from kasiros_app) — see migration 0031.

export type PlatformAuditEntry = {
  actorUserId: string;             // auth_user.id of the platform admin
  actorEmail?: string | null;      // snapshot for forensic readability
  action: string;                  // 'tenant.suspend' | 'tenant.resume' | etc.
  targetType?: string | null;      // 'tenant' | 'auth_user' | 'platform_user'
  targetId?: string | null;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
};

export async function recordPlatformAudit(entry: PlatformAuditEntry): Promise<void> {
  try {
    await db.insert(platformAuditLog).values({
      actorUserId: entry.actorUserId,
      actorEmail: entry.actorEmail ?? null,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      metadata: entry.metadata ?? null,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null
    });
  } catch (err) {
    // Audit must never block the user-facing action — log and move on. The
    // missing entry will be surfaced by the platform_audit_by_action index +
    // any external monitor watching for write-volume drops.
    // eslint-disable-next-line no-console
    console.error('[platformAudit] failed to record:', err);
  }
}
