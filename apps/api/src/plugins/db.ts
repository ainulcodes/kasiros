import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';

declare module 'fastify' {
  interface FastifyRequest {
    db: NodePgDatabase;
  }
}

type TxContext = { client: PoolClient; finalized: boolean };
const txContext = new WeakMap<object, TxContext>();

// Per TECHNICAL_DESIGN §2.1: every authed request runs inside a single Postgres
// transaction with `app.tenant_id` set transaction-locally via set_config(_, _, true).
//
// This is split into two plugins so the COMMIT hook can be registered AFTER plugins
// that write inside the same transaction (e.g., idempotency). Fastify hooks fire in
// registration order, so:
//
//   register(dbOpenPlugin)        ← opens tx (preHandler)
//   register(idempotencyPlugin)   ← inserts inside tx (onSend)
//   register(routes)
//   register(dbCommitPlugin)      ← commits / rolls back (onSend / onError)
//
// keeps every write in one atomic unit.

const dbOpenImpl: FastifyPluginAsync = async (fastify) => {
  fastify.decorateRequest('db', null as unknown as NodePgDatabase);

  fastify.addHook('preHandler', async (request) => {
    if (!request.tenantId) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [request.tenantId]);
    } catch (err) {
      client.release();
      throw err;
    }
    txContext.set(request, { client, finalized: false });
    request.db = drizzle(client);
  });

  fastify.addHook('onClose', async () => {
    await pool.end();
  });
};

const dbCommitImpl: FastifyPluginAsync = async (fastify) => {
  async function finalize(request: object, commit: boolean, log: { error: (...a: unknown[]) => void }) {
    const ctx = txContext.get(request);
    if (!ctx || ctx.finalized) return;
    ctx.finalized = true;
    try {
      await ctx.client.query(commit ? 'COMMIT' : 'ROLLBACK');
    } catch (err) {
      log.error({ err }, 'tx finalize failed');
    }
  }

  fastify.addHook('onSend', async (request, reply, payload) => {
    await finalize(request, reply.statusCode < 400, request.log);
    return payload;
  });

  fastify.addHook('onError', async (request) => {
    await finalize(request, false, request.log);
  });

  fastify.addHook('onResponse', async (request) => {
    const ctx = txContext.get(request);
    if (!ctx) return;
    txContext.delete(request);
    ctx.client.release();
  });
};

export const dbPlugin = fp(dbOpenImpl, { name: 'db-open' });
export const dbCommitPlugin = fp(dbCommitImpl, { name: 'db-commit' });
