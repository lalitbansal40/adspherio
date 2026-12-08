/**
 * End-to-end test (QA-03) against the local stack. Before running:
 *   pnpm infra:up && pnpm --filter @adspherio/api db:seed:demo && pnpm dev
 * then: pnpm --filter @adspherio/e2e e2e
 * Uses the installed Google Chrome (no browser download). Local only: it resets the demo admin's
 * two-factor login and reads emails from Mailpit.
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // One flow, step by step: the steps share accounts and data.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]],
  outputDir: 'results',
  use: {
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:5173',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1366, height: 900 },
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    // The publisher's page with the real ad tag (packages/ad-tag/demo).
    command: 'node ../packages/ad-tag/demo/serve.mjs',
    url: 'http://localhost:4600/',
    reuseExistingServer: true,
  },
});
