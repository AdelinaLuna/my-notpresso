// Playwright UI suite. Serves the repo root with a local static server; no app build step.
// Run: cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test
import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node support/static-server.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'phone',
      use: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true },
    },
    {
      name: 'cover',
      use: { viewport: { width: 260, height: 512 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    },
  ],
});
