import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const output = resolve(root, ".local/mobile-auth-acceptance");
mkdirSync(resolve(output, "public"), { recursive: true });
mkdirSync(resolve(output, "evidence"), { recursive: true });
const env = { ...process.env, PAIRFI_GATE_PORTS: "43991" };
const preload = resolve(import.meta.dirname, "no-network.cjs");
const commands = [
  ["scripts/mobile-auth-acceptance/css.cjs"],
  ["scripts/mobile-auth-acceptance/build.cjs"],
  ["scripts/mobile-auth-acceptance/build-auth.cjs"],
  ["scripts/mobile-auth-acceptance/build-session.cjs"],
  ["--require", preload, "scripts/mobile-auth-acceptance/session-browser.mjs"],
  ["--require", preload, "scripts/mobile-auth-acceptance/browser.mjs"],
  ["--require", preload, "--import", "tsx", "--test", "scripts/validate-wallet-auth.test.ts", "scripts/validate-session-lifecycle.test.ts"],
  ["--require", preload, "--import", "tsx", "scripts/validate-privy-session.ts"],
  ["--require", preload, "--import", "tsx", "scripts/validate-hosted-trading-lock.ts"],
  ["--require", preload, "--import", "tsx", "scripts/validate-terminal-next-preview-rc.ts"],
];
for (const args of commands) {
  console.log(`\nRunning ${args.at(-1)}`);
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`Acceptance passed. Evidence: ${output}/evidence`);
