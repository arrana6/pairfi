import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = path.dirname(fileURLToPath(import.meta.url));
const databasePath = "/tmp/pairfi-terminal-e2e/trading.sqlite";

export default defineConfig({
  testDir: path.join(root, "e2e"),
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  globalSetup: path.join(root, "e2e", "global-setup.ts"),
  use: {
    baseURL: "http://127.0.0.1:4781",
    viewport: { width: 1440, height: 900 },
    video: "on",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "rm -rf /tmp/pairfi-terminal-e2e && mkdir -p /tmp/pairfi-terminal-e2e && node --experimental-strip-types src/cli.ts serve",
    cwd: root,
    env: {
      ...process.env,
      PAIRFI_TS_DATABASE_PATH: databasePath,
      PAIRFI_TS_HTTP_PORT: "4781",
      PAIRFI_TS_HTTP_HOST: "127.0.0.1",
      PAIRFI_TS_EXECUTION_MODE: "paper",
      PAIRFI_TS_LIVE_AUTONOMOUS: "false",
      PAIRFI_TS_PRODUCTION_ROUTE_VERIFIED: "false",
      PAIRFI_TS_SCOPED_WALLET_DELEGATION_VERIFIED: "false",
      PAIRFI_TS_DISCOVERY_SOURCE: "fixture",
      PAIRFI_TS_EVIDENCE_SOURCE: "fixture",
      PAIRFI_TS_WORKER_POLL_MS: "200",
    },
    url: "http://127.0.0.1:4781/health",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
