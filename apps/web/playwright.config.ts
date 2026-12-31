import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { E2E_ADMIN_PASSWORD, E2E_BASE_URL, E2E_DB_PATH, E2E_PORT } from "./e2e/testEnv";

/** Runs against the current production build (`pnpm e2e` makes one first), with a temporary database. */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: E2E_BASE_URL,
    trace: "retain-on-failure",
  },
  globalSetup: path.resolve(__dirname, "./e2e/global-setup.ts"),
  webServer: {
    command: `next start -H 127.0.0.1 -p ${E2E_PORT}`,
    url: E2E_BASE_URL,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      DATABASE_PATH: E2E_DB_PATH,
      ADMIN_PASSWORD: E2E_ADMIN_PASSWORD,
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
