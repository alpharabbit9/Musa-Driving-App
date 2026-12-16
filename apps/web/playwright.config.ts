import { defineConfig, devices } from '@playwright/test';

/**
 * Every page of the website in a real browser, on the built files (`pnpm build` first, with
 * LIVEKIT_HOSTS="http://localhost:7880 ws://localhost:7880"). The API is stood in for by
 * tests/e2e/fake-api.ts; the class room is real, on the local LiveKit server
 * (`docker compose up -d livekit`).
 */
const port = 3110;

export default defineConfig({
  testDir: 'tests/e2e',
  // Two video rooms at once can stall Chrome's fake camera for good on an ordinary computer.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env['CI'],
  // Chrome's fake camera now and then dies by itself, for as long as that browser runs. A retry gets
  // a new one, and the report says "flaky".
  retries: 1,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    // CI installs Chromium; a developer machine uses its own Chrome.
    ...(process.env['CI'] ? {} : { channel: 'chrome' }),
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--auto-select-desktop-capture-source=Entire screen',
      ],
    },
  },
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], colorScheme: 'light' } },
    { name: 'phone', use: { ...devices['Pixel 7'], colorScheme: 'dark' } },
  ],
  webServer: {
    command: 'node scripts/serve-export.mjs',
    env: { PORT: String(port) },
    port,
    reuseExistingServer: false,
  },
});
