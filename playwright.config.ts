import { defineConfig } from '@playwright/test';

// The real app, built as it ships, in a real browser. Everything's made up and nothing leaves the
// computer: there are no Google, Microsoft, HMRC or Stripe keys here. Run with: npm run build && npm run test:browser
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: 0, // one that only passes the second time is a fault to look into
  workers: 2,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3123',
    acceptDownloads: true,
    // Tests that stand in for the site's answers need to be asked. offline.spec.ts lets it work.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    channel: process.env.CI ? 'chrome' : undefined,
    // A browser that's already on the computer, if you'd rather not download one.
    launchOptions: { executablePath: process.env.CHROME_PATH || undefined },
  },
  webServer: { command: 'npx next start -p 3123', url: 'http://localhost:3123/api/version', reuseExistingServer: !process.env.CI },
});
