// Playwright UI suite. Serves the repo root with a local static server; no app build step.
// Run: cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test
import { defineConfig } from '@playwright/test';

const PORT = process.env.E2E_PORT || 4173; // set E2E_PORT to run several checkouts at once
const VIEWPORTS = {
  phone: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true },
  cover: { viewport: { width: 360, height: 374 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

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
    reuseExistingServer: false, // another checkout's server would test the wrong files
  },
  // Every scenario runs against both UIs. Shell and component-page specs have no Classic counterpart.
  projects: ['classic', 'next'].flatMap((ui) => Object.entries(VIEWPORTS).map(([name, use]) => ({
    name: `${ui}-${name}`,
    use,
    metadata: { ui },
    testIgnore: ui === 'classic' ? ['**/shell.spec.js', '**/m3e-test-page.spec.js'] : [],
  }))),
});
