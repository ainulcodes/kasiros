import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './packages/db/src/schema',
  out: './packages/db/migrations',
  driver: 'pg',
  dbCredentials: {
    connectionString: process.env.DATABASE_URL ?? 'postgres://localhost:5432/kasiros'
  }
});
