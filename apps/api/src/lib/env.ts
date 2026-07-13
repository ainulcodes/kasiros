// Fail-fast environment validation. Called at API boot before anything else
// runs so missing/malformed config dies with a clear, actionable error message
// instead of a cryptic crash 200ms later.
//
// Two posture switches:
//   * NODE_ENV=production tightens validation (e.g. JWT_SECRET must not be the
//     dev default 'changeme').
//   * Anything else allows the dev defaults defined in .env.example.

type Issue = { var: string; reason: string };

export function validateEnv(env: NodeJS.ProcessEnv = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const issues: Issue[] = [];

  const required = ['DATABASE_URL', 'JWT_SECRET'];
  for (const key of required) {
    if (!env[key]) issues.push({ var: key, reason: 'required' });
  }

  if (isProd && env.JWT_SECRET === 'changeme') {
    issues.push({ var: 'JWT_SECRET', reason: 'must not be the dev default in production' });
  }

  // DATABASE_URL must use the kasiros_app role (or read-only equivalent for
  // tests) — never postgres. Migrations run as postgres via MIGRATIONS_DATABASE_URL.
  if (
    env.DATABASE_URL &&
    !/^postgres(ql)?:\/\/(kasiros_app|kasiros_analytics|postgres)/.test(env.DATABASE_URL)
  ) {
    issues.push({ var: 'DATABASE_URL', reason: 'should use kasiros_app role for RLS (postgres bypasses RLS)' });
  }
  if (isProd && /:\/\/postgres:/.test(env.DATABASE_URL ?? '')) {
    issues.push({
      var: 'DATABASE_URL',
      reason: 'must use kasiros_app (NOT postgres) in production — superuser bypasses RLS'
    });
  }

  // Port sanity.
  if (env.PORT && Number.isNaN(Number(env.PORT))) {
    issues.push({ var: 'PORT', reason: `not a number: ${env.PORT}` });
  }

  if (issues.length > 0) {
    const formatted = issues.map((i) => `  - ${i.var}: ${i.reason}`).join('\n');
    throw new Error(
      `Environment validation failed:\n${formatted}\n\nSee .env.example for the required shape.`
    );
  }
}
