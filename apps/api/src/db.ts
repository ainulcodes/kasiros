import { Pool } from 'pg';

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ?? 'postgres://kasiros_app:kasiros_app@localhost:5432/kasiros'
});

export { tenants, products, eventOutbox, idempotencyRecords, auditLog } from '@kasiros/db';
