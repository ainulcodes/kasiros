import { defineConfig, devices } from '@playwright/test';

// Playwright drives the actual UI through Chromium against the dev (or prod)
// stack. Each spec file gets its own browser context; we don't reuse auth
// between specs so the bootstrap test stays independent.
//
// To run: `pnpm e2e` (one-shot) or `pnpm e2e:ui` (interactive).
// Browsers ship separately — run `pnpm exec playwright install chromium` once.

export default defineConfig({
  testDir: './e2e/tests',
  timeout: 30_000,
  fullyParallel: false,           // sequential — these are stateful bootstrap flows
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: process.env.WEB_URL ?? 'http://localhost:3001',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
