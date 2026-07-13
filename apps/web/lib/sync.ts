'use client';

// Drain loop: try to POST pending ops to /v1/pos/sync/operations every N
// seconds (or immediately on `online` event). Per-op response writes back
// into the IndexedDB row.

import { apiCall } from './api';
import {
  getDeviceId,
  listPending,
  markConflict,
  markError,
  markSynced,
  pendingCount,
  type OutboxOp
} from './outbox';

type SyncResult = {
  client_op_id: string;
  status: 'ok' | 'replay' | 'conflict' | 'error';
  server_state?: Record<string, unknown>;
  conflict?: Record<string, unknown>;
  error?: { code: string; message: string };
};

const DRAIN_INTERVAL_MS = 15_000;
const BATCH_SIZE = 50;

let drainTimer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

export type SyncStatus = {
  online: boolean;
  pending: number;
};

const listeners = new Set<(s: SyncStatus) => void>();

function emit(s: SyncStatus) {
  for (const l of listeners) l(s);
}

export function subscribe(l: (s: SyncStatus) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export async function drainOnce(token: string | null): Promise<void> {
  if (inFlight || !token) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  inFlight = true;
  try {
    const pending = await listPending();
    if (pending.length === 0) return;
    const batch = pending.slice(0, BATCH_SIZE);
    const deviceId = await getDeviceId();
    const res = await apiCall<{ data: { results: SyncResult[] } }>('/v1/pos/sync/operations', {
      method: 'POST',
      token,
      body: {
        device_id: deviceId,
        ops: batch.map((op) => ({
          client_op_id: op.client_op_id,
          type: op.type,
          payload: op.payload,
          occurred_at: op.occurred_at
        }))
      }
    });
    for (const r of res.data.results) {
      if (r.status === 'ok' || r.status === 'replay') {
        await markSynced(r.client_op_id, r.server_state ?? {});
      } else if (r.status === 'conflict') {
        await markConflict(r.client_op_id, r.conflict ?? {});
      } else if (r.error) {
        await markError(r.client_op_id, `${r.error.code}: ${r.error.message}`);
      } else {
        await markError(r.client_op_id, 'unknown error');
      }
    }
    emit({ online: navigator.onLine, pending: await pendingCount() });
  } catch (e) {
    // Network or server-side blip — leave ops pending; mark attempt as failed
    // on every op in the batch so the badge reflects retries.
    const pending = await listPending();
    for (const op of pending.slice(0, BATCH_SIZE)) {
      await markError(op.client_op_id, e instanceof Error ? e.message : 'sync failed');
    }
  } finally {
    inFlight = false;
  }
}

export function startDrainLoop(getToken: () => string | null): () => void {
  if (typeof window === 'undefined') return () => {};

  // Drain on online + at interval.
  const onlineHandler = () => drainOnce(getToken());
  window.addEventListener('online', onlineHandler);
  drainTimer = setInterval(() => drainOnce(getToken()), DRAIN_INTERVAL_MS);

  // Initial drain in case anything was left from a previous session.
  drainOnce(getToken());

  return () => {
    window.removeEventListener('online', onlineHandler);
    if (drainTimer) clearInterval(drainTimer);
  };
}

// Helper for components that need an at-a-glance status.
export async function currentStatus(): Promise<SyncStatus> {
  return {
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    pending: await pendingCount()
  };
}

export type { OutboxOp };
