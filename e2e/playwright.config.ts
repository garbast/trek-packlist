import { defineConfig } from '@playwright/test';

// Runs against the local test instance (npm run test-instance:up + deploy:test-instance).
// The mkcert CA must be passed via NODE_EXTRA_CA_CERTS for API calls; the browser
// ignores HTTPS errors because the CA is not necessarily in the system store.
export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: process.env.TREK_BASE ?? 'https://trek.localhost',
    ignoreHTTPSErrors: true,
    viewport: { width: 1600, height: 900 },
    trace: 'retain-on-failure',
  },
  outputDir: '../.e2e-results',
});
