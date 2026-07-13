// Vitest globals.
//
// Tests share the same Postgres (and ideally Redis) instance the dev compose runs
// — RLS keeps tests isolated by giving each its own tenant id. Set the DSNs to the
// host-side ports (5433 / 6380) before importing the app.

process.env.LOG_LEVEL ??= 'silent';
process.env.JWT_SECRET ??= 'changeme';
process.env.DATABASE_URL ??=
  'postgres://kasiros_app:kasiros_app@localhost:5433/kasiros';
process.env.ANALYTICS_DATABASE_URL ??=
  'postgres://kasiros_analytics:kasiros_analytics@localhost:5433/kasiros';
process.env.REDIS_URL ??= 'redis://localhost:6380';
// Tests don't want background timers or rate-limit interactions.
process.env.RELAY_DISABLED = 'true';
process.env.RATE_LIMIT_DISABLED = 'true';
