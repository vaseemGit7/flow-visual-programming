import { defineConfig } from '@playwright/test';

/**
 * E2E runs against the Vite dev server. By default it uses the locally
 * installed Google Chrome (no browser download needed). Set
 * FLOW_E2E_CHANNEL=bundled to use Playwright's own Chromium instead
 * (requires `npx playwright install chromium`).
 */
const channel = process.env.FLOW_E2E_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5199',
    headless: true,
    viewport: { width: 1440, height: 900 },
    ...(channel === 'bundled' ? {} : { channel }),
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx vite --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
