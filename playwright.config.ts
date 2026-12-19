import { defineConfig, devices } from "@playwright/test";

// Browser tests. Solo and accessibility tests run against a production build with
// no Supabase settings (solo works offline). The two-player test needs a Supabase
// project with email sign-in and two test accounts; see e2e/versus.spec.ts.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100", trace: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: "npx next start -p 3100",
    port: 3100,
    reuseExistingServer: true,
  },
});
