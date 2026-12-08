import { defineConfig, devices } from "@playwright/test";

const port = 4273;

export default defineConfig({
  testDir: "./e2e",
  // The local API counts code requests per IP and every test shares one, so the suite
  // runs in one worker and e2e/global-setup.ts resets the counters before each run.
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "on-first-retry" },
  projects: [
    // Nearly every guest arrives from a text link, so the phone layout is the one we test.
    { name: "phone", use: { ...devices["Pixel 7"] }, grepInvert: /@desktop/ },
    // Layout checks only; the flows are covered at phone size.
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, grep: /@desktop/ },
  ],
  webServer: {
    command: `npm run db:migrate:local && npm run build && npm run preview -- --port ${port} --strictPort`,
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
