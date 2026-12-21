import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/debates',
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4319', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'bun run start:debates --hostname 127.0.0.1 --port 4319',
    url: 'http://127.0.0.1:4319/robots.txt',
    reuseExistingServer: !process.env.CI,
    env: { NEXT_PUBLIC_APP_VARIANT: 'debates', DISABLE_SENTRY: '1', NEXT_TELEMETRY_DISABLED: '1' },
    timeout: 60_000,
  },
});
