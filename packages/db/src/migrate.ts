import { Client } from 'pg';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'migrations');

const url =
  process.env.MIGRATIONS_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://postgres:postgres@localhost:5432/kasiros';

const client = new Client({ connectionString: url });
await client.connect();

await client.query(`
  CREATE TABLE IF NOT EXISTS _kasiros_migrations (
    name        text PRIMARY KEY,
    checksum    text NOT NULL,
    applied_at  timestamptz NOT NULL DEFAULT now()
  )
`);

const files = (await readdir(migrationsDir))
  .filter((f) => f.endsWith('.sql'))
  .sort();

let applied = 0;
for (const name of files) {
  const sql = await readFile(join(migrationsDir, name), 'utf8');
  const checksum = createHash('sha256').update(sql).digest('hex');

  const existing = await client.query<{ checksum: string }>(
    'SELECT checksum FROM _kasiros_migrations WHERE name = $1',
    [name]
  );

  if (existing.rowCount && existing.rowCount > 0) {
    if (existing.rows[0].checksum !== checksum) {
      throw new Error(`Migration ${name} checksum mismatch — refusing to re-apply`);
    }
    continue;
  }

  console.log(`▶ applying ${name}`);
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query(
      'INSERT INTO _kasiros_migrations (name, checksum) VALUES ($1, $2)',
      [name, checksum]
    );
    await client.query('COMMIT');
    applied += 1;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

console.log(applied === 0 ? 'no pending migrations' : `applied ${applied} migration(s)`);
await client.end();
