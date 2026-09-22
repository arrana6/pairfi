/** Disposable PostgreSQL only. Never reads .env or inherited database settings. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve, join } from "node:path";
import { createServer } from "node:net";

const root = process.cwd();
mkdirSync(resolve(root, ".local"), { recursive: true });
const dir = mkdtempSync(resolve(root, ".local/launch-round1-"));
const data = join(dir, "postgres");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
  LANG: "en_US.UTF-8", TZ: "UTC", NEXT_TELEMETRY_DISABLED: "1" };
const run = (bin, args, extra = {}) => execFileSync(bin, args, { cwd: root, env: { ...env, ...extra }, stdio: "inherit" });
const socket = createServer();
await new Promise((resolve, reject) => { socket.once("error", reject); socket.listen(0, "127.0.0.1", resolve); });
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
let started = false;
try {
  run("initdb", ["-D", data, "-A", "trust", "-U", "pairfi_test", "--no-locale", "-E", "UTF8"]);
  run("pg_ctl", ["-D", data, "-l", join(dir, "postgres.log"), "-o",
    `-h 127.0.0.1 -p ${port} -k '' -F -c shared_buffers=16MB -c max_connections=10`, "-w", "start"]);
  started = true;
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "pairfi_test", "pairfi_launch_round1"]);
  const url = `postgresql://pairfi_test@127.0.0.1:${port}/pairfi_launch_round1`;
  run("pnpm", ["exec", "tsx", "scripts/validate-launch-round1.ts"], { PAIRFI_TEST_DATABASE_URL: url });
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "pairfi_test", "pairfi_launch_round1_integration"]);
  run("pnpm", ["exec", "tsx", "scripts/validate-launch-round1-integration.ts"], {
    PAIRFI_TEST_DATABASE_URL: url + "_integration", NEXT_PUBLIC_CHAIN_ID: "46630",
  });
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "pairfi_test", "pairfi_discovery_storage"]);
  run("pnpm", ["exec", "tsx", "scripts/validate-discovery-storage.ts"], {
    PAIRFI_TEST_DATABASE_URL: `postgresql://pairfi_test@127.0.0.1:${port}/pairfi_discovery_storage`,
  });
} finally {
  // Stops only the disposable cluster this invocation successfully started.
  if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
}
