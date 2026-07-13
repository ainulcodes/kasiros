import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { isNull, sql } from 'drizzle-orm';
import { eventOutbox } from '@kasiros/db';
import type { Publisher, DomainEvent } from './publisher.js';

// Outbox relay (TECHNICAL_DESIGN §4.4).
//
// Reads pending rows from `event_outbox`, publishes them through the configured
// `Publisher`, marks `published_at`. Connects as `kasiros_analytics` (BYPASSRLS)
// so it can see all tenants in one query — every consumer downstream still keys
// off `event.tenant_id`.
//
// Cloud migration: this in-process relay should move to a dedicated Cloud Run
// service / worker (`apps/event-relay-worker`) before production. Until then it
// runs alongside the api so dev gets at-least-once delivery without extra infra.

export type RelayOptions = {
  publisher: Publisher;
  log: { info: (obj: object, msg?: string) => void; error: (obj: object, msg?: string) => void };
  pollIntervalMs?: number;
  batchSize?: number;
  connectionString?: string;
};

export function startRelay(opts: RelayOptions) {
  const url =
    opts.connectionString ??
    process.env.ANALYTICS_DATABASE_URL ??
    process.env.DATABASE_URL ??
    'postgres://kasiros_analytics:kasiros_analytics@localhost:5432/kasiros';

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool);
  const interval = opts.pollIntervalMs ?? 1000;
  const batch = opts.batchSize ?? 50;

  let stopped = false;
  let inFlight: Promise<void> | null = null;

  async function tick() {
    if (stopped) return;
    try {
      // SKIP LOCKED so multiple relay replicas don't double-publish a row.
      const rows = await db.execute<{
        id: string;
        tenant_id: string;
        type: string;
        payload: Record<string, unknown>;
        occurred_at: Date;
      }>(sql`
        SELECT id, tenant_id, type, payload, occurred_at
        FROM event_outbox
        WHERE published_at IS NULL
        ORDER BY occurred_at ASC
        LIMIT ${batch}
        FOR UPDATE SKIP LOCKED
      `);

      for (const row of rows.rows ?? []) {
        const event: DomainEvent = {
          id: row.id,
          type: row.type,
          tenant_id: row.tenant_id,
          occurred_at: new Date(row.occurred_at).toISOString(),
          payload: row.payload
        };
        await opts.publisher.publish(event);
        await db
          .update(eventOutbox)
          .set({ publishedAt: new Date() })
          .where(sql`${eventOutbox.id} = ${row.id} AND ${isNull(eventOutbox.publishedAt)}`);
      }
    } catch (err) {
      opts.log.error({ err }, 'relay.tick.error');
    }
  }

  const timer = setInterval(() => {
    if (inFlight) return;
    inFlight = tick().finally(() => {
      inFlight = null;
    });
  }, interval);

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      if (inFlight) await inFlight;
      await pool.end();
    }
  };
}
