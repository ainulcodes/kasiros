import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://localhost:5432/kasiros'
});

export const db = drizzle(pool);
export type DbClient = typeof db;
export * from './schema/index.js';
