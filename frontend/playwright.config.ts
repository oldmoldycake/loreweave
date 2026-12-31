import { defineConfig, devices } from '@playwright/test'

/** Browser tests against a running Loreweave: `docker compose up` for the
 * real thing, worker and media storage included. See README.md. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    // What people do most, also on a phone. (Maps can't be edited there.)
    {
      name: 'phone',
      use: devices['Pixel 7'],
      testMatch: ['main-flow.spec.ts', 'history.spec.ts', 'writing.spec.ts'],
    },
  ],
})
