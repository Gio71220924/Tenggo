import { defineConfig, devices } from '@playwright/test';

// End-to-end against the local API (decision 41): a fresh local D1 per run, codes read from its test outbox.
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'github' : 'list',
  use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5173', viewport: { width: 1280, height: 900 }, trace: 'retain-on-failure' },
  webServer: [
    { command: 'node scripts/e2e-serve.mjs', cwd: '../api', port: 8787, timeout: 180_000, stdout: 'ignore' },
    // The production build, so every flow runs under its CSP and SRI.
    {
      command: 'node node_modules/vite/bin/vite.js build && node node_modules/vite/bin/vite.js preview --port 5173 --strictPort',
      port: 5173,
      timeout: 120_000,
      env: { VITE_API_URL: 'http://localhost:8787' },
    },
  ],
});
