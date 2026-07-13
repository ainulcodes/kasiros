'use client';

// IndexedDB-backed outbox for offline POS ops.
//
// Keeps it tiny: raw IndexedDB API (no `idb` dependency), one object store
// `ops` keyed by `client_op_id`, with attempts + last error per row so the
// drain loop can back off intelligently.
//
// TECHNICAL_DESIGN §6.8.1 — local storage shape.

export type OutboxOp = {
  client_op_id: string;
  device_id: string;
  type: 'transaction.create' | 'shift.open' | 'cash_drawer.movement';
  payload: Record<string, unknown>;
  occurred_at: string;            // ISO timestamp at enqueue time
  attempt_count: number;
  last_error: string | null;
  status: 'pending' | 'synced' | 'conflict';
  server_state: Record<string, unknown> | null;
};

const DB_NAME = 'kasiros-offline';
const DB_VERSION = 1;
const STORE = 'ops';
const META_STORE = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(new Error('IndexedDB not available'));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'client_op_id' });
        s.createIndex('status', 'status');
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | T): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const store = t.objectStore(STORE);
        let value: T;
        try {
          const result = fn(store);
          if (result && typeof result === 'object' && 'onsuccess' in (result as object)) {
            const req = result as IDBRequest<T>;
            req.onsuccess = () => { value = req.result; };
          } else {
            value = result as T;
          }
        } catch (e) {
          t.abort();
          return reject(e);
        }
        t.oncomplete = () => resolve(value);
        t.onerror = () => reject(t.error);
      })
  );
}

function metaTx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | T): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(META_STORE, mode);
        const store = t.objectStore(META_STORE);
        let value: T;
        try {
          const result = fn(store);
          if (result && typeof result === 'object' && 'onsuccess' in (result as object)) {
            const req = result as IDBRequest<T>;
            req.onsuccess = () => { value = req.result; };
          } else {
            value = result as T;
          }
        } catch (e) {
          t.abort();
          return reject(e);
        }
        t.oncomplete = () => resolve(value);
        t.onerror = () => reject(t.error);
      })
  );
}

// Crockford-base32 ULID-ish id. Good enough for client_op_id; deterministic
// per call. Real production should use `ulid` or `crypto.randomUUID`.
export function clientOpId(): string {
  const ts = Date.now().toString(36).toUpperCase().padStart(10, '0');
  const rand = crypto
    .getRandomValues(new Uint8Array(8))
    .reduce((s, b) => s + b.toString(16).padStart(2, '0').toUpperCase(), '');
  return `${ts}${rand}`;
}

export async function enqueue(op: Omit<OutboxOp, 'attempt_count' | 'last_error' | 'status' | 'server_state' | 'occurred_at'> & { occurred_at?: string }): Promise<void> {
  const row: OutboxOp = {
    attempt_count: 0,
    last_error: null,
    status: 'pending',
    server_state: null,
    occurred_at: op.occurred_at ?? new Date().toISOString(),
    ...op
  };
  await tx('readwrite', (s) => s.put(row));
}

export async function listPending(): Promise<OutboxOp[]> {
  return tx<OutboxOp[]>('readonly', (s) => {
    const req = s.index('status').getAll('pending');
    return req as unknown as IDBRequest<OutboxOp[]>;
  });
}

export async function listAll(): Promise<OutboxOp[]> {
  return tx<OutboxOp[]>('readonly', (s) => s.getAll() as IDBRequest<OutboxOp[]>);
}

export async function markSynced(
  clientOpIdValue: string,
  serverState: Record<string, unknown>
): Promise<void> {
  await tx('readwrite', (s) => {
    const req = s.get(clientOpIdValue);
    req.onsuccess = () => {
      const existing = req.result as OutboxOp | undefined;
      if (!existing) return;
      const updated: OutboxOp = {
        ...existing,
        status: 'synced',
        server_state: serverState,
        last_error: null
      };
      s.put(updated);
    };
    return req;
  });
}

export async function markConflict(
  clientOpIdValue: string,
  conflict: Record<string, unknown>
): Promise<void> {
  await tx('readwrite', (s) => {
    const req = s.get(clientOpIdValue);
    req.onsuccess = () => {
      const existing = req.result as OutboxOp | undefined;
      if (!existing) return;
      s.put({
        ...existing,
        status: 'conflict',
        server_state: conflict,
        last_error: (conflict.type as string) ?? 'conflict'
      });
    };
    return req;
  });
}

export async function markError(clientOpIdValue: string, message: string): Promise<void> {
  await tx('readwrite', (s) => {
    const req = s.get(clientOpIdValue);
    req.onsuccess = () => {
      const existing = req.result as OutboxOp | undefined;
      if (!existing) return;
      s.put({
        ...existing,
        attempt_count: existing.attempt_count + 1,
        last_error: message
      });
    };
    return req;
  });
}

// Device id stays the same across reloads.
export async function getDeviceId(): Promise<string> {
  return metaTx<string>('readwrite', (s) => {
    const req = s.get('device_id');
    req.onsuccess = () => {
      let id = req.result as string | undefined;
      if (!id) {
        id = clientOpId();
        s.put(id, 'device_id');
      }
    };
    return req as unknown as IDBRequest<string>;
  }).then((stored) => stored ?? clientOpId());
}

// Pending op count — used by the sidebar badge.
export async function pendingCount(): Promise<number> {
  return tx<number>('readonly', (s) => {
    const req = s.index('status').count('pending');
    return req;
  });
}
