import { expect, test } from '@playwright/test';

// End-to-end happy-path: a brand new operator can sign in, bootstrap a tenant,
// and reach the dashboard. Smoke scripts cover the API in isolation; this is
// the only test that proves the actual browser → web → api wiring works.

test('OWNER bootstrap: login → onboarding → dashboard', async ({ page }) => {
  // Generate a unique tenant + user id per test run so reruns don't collide.
  const stamp = Date.now().toString(36).toUpperCase();
  const tenantId = `T_E2E_${stamp}`;
  const userId = `U_E2E_${stamp}`;

  // 1. Login — pasted tenant + user id, OWNER role (bootstrap path).
  await page.goto('/login');
  await page.getByLabel('Tenant ID').fill(tenantId);
  await page.getByLabel('External user ID (sub)').fill(userId);
  await page.getByRole('button', { name: 'Continue' }).click();

  // 2. With a fresh tenant id, the layout's BOOTSTRAP_REQUIRED redirect
  // sends us to /onboarding. Wait until that lands.
  await page.waitForURL(/\/onboarding/, { timeout: 15_000 });

  await page
    .getByLabel(/business name/i)
    .or(page.getByPlaceholder(/Toko|business/i))
    .first()
    .fill('E2E Coffee Shop');

  await page.getByRole('button', { name: /create|continue|next/i }).first().click();

  // 3. Layout sees the tenant now exists; lands on the dashboard.
  await page.waitForURL('**/', { timeout: 15_000 });
  await expect(page.getByRole('heading').first()).toBeVisible();
});

test('dashboard renders the sidebar with engine links', async ({ page }) => {
  // Same bootstrap as the previous test (each spec is independent).
  const stamp = Date.now().toString(36).toUpperCase() + 'B';
  await page.goto('/login');
  await page.getByLabel('Tenant ID').fill(`T_E2E_${stamp}`);
  await page.getByLabel('External user ID (sub)').fill(`U_E2E_${stamp}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
  await page.getByLabel(/business name/i).or(page.getByPlaceholder(/Toko|business/i)).first()
    .fill('E2E Dashboard');
  await page.getByRole('button', { name: /create|continue|next/i }).first().click();
  await page.waitForURL('**/', { timeout: 15_000 });

  // Sidebar should expose every engine entry post-pro-bootstrap.
  // We check a couple of key labels; the sidebar is the single source of truth
  // for "the tenant is properly wired up".
  await expect(page.getByRole('link', { name: 'POS Terminal' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Transactions' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Shifts' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Tax \(PPN\)/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Customers' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tables' })).toBeVisible();
});
