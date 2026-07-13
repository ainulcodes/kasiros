// IMPORTANT: tracing must be loaded BEFORE any module that gets instrumented.
// Auto-instrumentations patch modules at import time.
import './tracing.js';

import { buildApp } from './app.js';
import { validateEnv } from './lib/env.js';

try {
  validateEnv();
} catch (e) {
  // No logger built yet — fall back to stderr so the container log captures it.
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const server = await buildApp();
const port = Number(process.env.PORT ?? 4000);

try {
  await server.listen({ port, host: '0.0.0.0' });
  server.log.info(`API running on http://0.0.0.0:${port}`);
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
