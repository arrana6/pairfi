/**
 * Static Terminal Next Preview RC contract.
 * No network, database, RPC, migration, or wallet transaction.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "../lib/chain/config";
import { previewLockTrading } from "../lib/data/mode";
import { canExecuteTrade } from "../lib/product/graduation";
import { INTEL_WINDOWS } from "../lib/intel/constants";
import { dyorFormat } from "../lib/intel/legacy-dyor-contract";
import { ReportError, parseReportRequest } from "../lib/intel/report-contract";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const passed = (name: string) => console.log(`PASS [STATIC] ${name}`);

const manifest = JSON.parse(read("docs/market-terminal/preview-rc/ENVIRONMENT_MANIFEST.json")) as {
  branch: string;
  databaseUrlRequiredByHostedRuntime: boolean;
  agentsDatabaseUrlRequired: boolean;
  variables: { name: string; required: boolean; status: string; futureSource: string }[];
};
const statuses = new Set([
  "READY",
  "COPY_FROM_APPROVED_V1_PREVIEW",
  "WAIT_FOR_AWS_DISCOVERY",
  "WAIT_FOR_AWS_AGENTS",
  "USER_ACTION_REQUIRED",
  "NOT_REQUIRED",
]);
const requiredNames = [
  "NEXT_PUBLIC_CHAIN_ID",
  "NEXT_PUBLIC_CHAIN_NAME",
  "NEXT_PUBLIC_RPC_URL",
  "NEXT_PUBLIC_EXPLORER_URL",
  "NEXT_PUBLIC_NATIVE_SYMBOL",
  "NEXT_PUBLIC_FACTORY_ADDRESS",
  "NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS",
  "NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS",
  "NEXT_PUBLIC_PRIVY_APP_ID",
  "PRIVY_JWKS_URL",
  "PAIRFI_NATIVE_API_URL",
  "PAIRFI_NATIVE_API_TOKEN",
  "PAIRFI_DISCOVERY_API_URL",
  "PAIRFI_DISCOVERY_API_TOKEN",
  "PAIRFI_AGENTS_API_URL",
  "PAIRFI_AGENTS_API_TOKEN",
  "DATABASE_URL",
  "AGENTS_DATABASE_URL",
];
assert.equal(manifest.databaseUrlRequiredByHostedRuntime, false);
assert.equal(manifest.agentsDatabaseUrlRequired, false);
for (const name of requiredNames) {
  const row = manifest.variables.find((item) => item.name === name);
  assert.ok(row, name);
  assert.ok(statuses.has(row.status), row.status);
  assert.equal(/postgres:\/\/\S+|sk_live_|eyJ[A-Za-z0-9_-]{8,}/.test(JSON.stringify(row)), false);
}
assert.equal(manifest.variables.find((item) => item.name === "DATABASE_URL")?.status, "NOT_REQUIRED");
assert.equal(manifest.variables.find((item) => item.name === "AGENTS_DATABASE_URL")?.status, "NOT_REQUIRED");
assert.equal(manifest.variables.find((item) => item.name === "PAIRFI_AGENTS_API_URL")?.status, "WAIT_FOR_AWS_AGENTS");
assert.equal(manifest.variables.find((item) => item.name === "PAIRFI_AGENTS_API_TOKEN")?.status, "WAIT_FOR_AWS_AGENTS");
assert.equal(manifest.variables.find((item) => item.name === "PAIRFI_DISCOVERY_API_URL")?.status, "WAIT_FOR_AWS_DISCOVERY");
assert.equal(manifest.variables.find((item) => item.name === "PAIRFI_DISCOVERY_API_TOKEN")?.status, "WAIT_FOR_AWS_DISCOVERY");
passed("env manifest names and statuses");

const vercel = JSON.parse(read("vercel.json")) as { buildCommand: string; git: { deploymentEnabled: Record<string, boolean> } };
assert.equal(vercel.buildCommand, "pnpm exec next build --webpack");
assert.doesNotMatch(vercel.buildCommand, /hosted-migrate|prisma/);
assert.equal(vercel.git.deploymentEnabled["integration/pairfi-terminal-next"], false);
assert.equal(vercel.git.deploymentEnabled["integration/pairfi-terminal-next-preview-rc"], false);
assert.equal(vercel.git.deploymentEnabled["integration/pairfi-terminal-next-preview-rc2-assembly"], false);
assert.equal(vercel.git.deploymentEnabled["integration/phase7-prep"], false);
assert.equal(vercel.git.deploymentEnabled["repair/trader-terminal-integrated"], false);
assert.equal(vercel.git.deploymentEnabled["integration/pairfi-v1-final"], true);
assert.equal(vercel.git.deploymentEnabled.main, undefined);
assert.equal(vercel.git.deploymentEnabled.production, undefined);
assert.match(read("scripts/hosted-migrate.mjs"), /if \(process\.env\.VERCEL !== "1"\)/);
assert.match(read("package.json"), /"build:safe": "next build --webpack"/);
passed("auto-deploy disabled and safe build skips hosted migrations");

const db = read("lib/db.ts");
const agentsDb = read("lib/agents/db.ts");
assert.match(db, /VERCEL === "1"/);
assert.match(db, /Hosted Preview cannot open DATABASE_URL/);
assert.match(agentsDb, /VERCEL === "1"/);
assert.match(agentsDb, /Hosted Preview cannot open AGENTS_DATABASE_URL/);
assert.doesNotMatch(agentsDb, /env\.DATABASE_URL/);
for (const route of [
  "app/api/intel/ask/[chainId]/[address]/route.ts",
  "app/api/intel/dyor/[chainId]/[address]/route.ts",
]) {
  const source = read(route);
  assert.match(source, /readRemoteDyorReport|readRemoteLegacyDyor/);
  assert.doesNotMatch(source, /from ["']@\/lib\/db|from ["']@\/lib\/agents\/db|prisma|gatherDyorReport|loadDyorBundle/);
}
passed("hosted database refusal");

const privy = read("lib/auth/privy-session.ts");
assert.match(privy, /PRIVY_JWKS_URL/);
assert.match(privy, /createRemoteJWKSet/);
assert.doesNotMatch(privy, /PRIVY_VERIFICATION_KEY|BEGIN PUBLIC KEY|createPublicKey/);
assert.match(privy, /url\.protocol !== "https:"/);
passed("remote Privy JWKS without PEM fallback");

const nextConfig = read("next.config.ts");
assert.match(nextConfig, /Number\(""\) is chain 0/);
assert.match(nextConfig, /configuredChain \|\| \(onVercel \? "46630"/);
assert.match(nextConfig, /Hosted Vercel builds must not fall back to Anvil 31337/);
passed("blank-chain fallback is 46630 on Vercel");

assert.equal(ROBINHOOD_TESTNET_CHAIN_ID, 46630);
assert.equal(ROBINHOOD_CHAIN_ID, 4663);
assert.deepEqual([...INTEL_WINDOWS], ["1h", "6h", "24h", "7d"]);
const token = "0x1111111111111111111111111111111111111111";
const v2 = "0x2222222222222222222222222222222222222222";
const v4 = `0x${"ab".repeat(32)}`;
assert.equal(parseReportRequest("46630", token, new URLSearchParams({ venue: "pairfi-native", poolId: v4, window: "24h" })).chainId, 46630);
assert.throws(() => parseReportRequest("46630", token, new URLSearchParams({ venue: "pairfi-native", poolId: v2, window: "24h" })), (error: unknown) => error instanceof ReportError);
assert.throws(() => parseReportRequest("46630", token, new URLSearchParams({ venue: "uniswap-v4", poolId: v4, window: "24h" })), (error: unknown) => error instanceof ReportError && error.code === "UNSUPPORTED_VENUE");
assert.throws(() => parseReportRequest("4663", token, new URLSearchParams({ venue: "pairfi-native", poolId: v2, window: "24h" })), (error: unknown) => error instanceof ReportError && error.code === "UNSUPPORTED_VENUE");
const exactV4 = parseReportRequest("4663", token, new URLSearchParams({ venue: "uniswap-v4", poolId: v4, window: "7d" }));
assert.equal(exactV4.poolId, v4);
assert.equal(exactV4.marketKey, `4663:uniswap-v4:${v4}`);
assert.throws(() => parseReportRequest("4663", token, new URLSearchParams({ venue: "uniswap-v4", poolId: v2, window: "24h" })), (error: unknown) => error instanceof ReportError);
assert.equal(parseReportRequest("4663", token, new URLSearchParams({ venue: "uniswap-v2", poolId: v2, window: "1h" })).venue, "uniswap-v2");
assert.throws(() => parseReportRequest("4663", token, new URLSearchParams({ window: "15m" })), (error: unknown) => error instanceof ReportError && error.code === "INVALID_WINDOW");
assert.equal(dyorFormat(new URLSearchParams()), "legacy");
assert.equal(dyorFormat(new URLSearchParams({ format: "ask-v1" })), "ask-v1");
assert.equal(dyorFormat(new URLSearchParams({ format: "legacy" })), "legacy");
passed("exact Native 46630 / Discovery 4663 identity, V2/V4 pool identity, windows, and legacy DYOR");

const discovery = read("lib/discovery/remote.ts");
assert.match(discovery, /process\.env\.PAIRFI_DISCOVERY_API_URL/);
assert.match(discovery, /process\.env\.PAIRFI_DISCOVERY_API_TOKEN/);
assert.doesNotMatch(discovery, /trycloudflare|loca\.lt|ngrok/);
const native = read("lib/native-api.ts");
assert.match(native, /PAIRFI_NATIVE_API_URL/);
assert.match(native, /PAIRFI_NATIVE_API_TOKEN/);
passed("Native and Discovery transports stay environment-driven");

assert.equal(previewLockTrading({ VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" }), true);
assert.equal(previewLockTrading({ PAIRFI_PREVIEW_LOCK_TRADING: "false" }), false);
assert.equal(previewLockTrading({ PAIRFI_PREVIEW_LOCK_TRADING: "true" }), true);
assert.equal(canExecuteTrade("curve", true, "ACTIVE_CURVE"), false);
assert.equal(canExecuteTrade("v2", true, "GRADUATED"), false);
assert.equal(canExecuteTrade("v4", true, "GRADUATED", { v4TradingEnabled: true }), false);
for (const file of ["components/trading-panel.tsx", "components/launch-wizard.tsx", "components/add-pair-panel.tsx"]) {
  assert.match(read(file), /previewLock/);
}
assert.match(read("components/add-pair-panel.tsx"), /Secondary pair locked in this preview/);
passed("hosted signing lock overrides a false Preview flag");

const skip = new Set(["node_modules", ".next", ".git", "contracts", "docs", "evidence", "public"]);
const forbiddenImport = /(?:@\/lib\/db|@\/lib\/agents\/db|@\/lib\/native-database|@\/lib\/generated\/prisma|@prisma\/client|@prisma\/adapter-pg|@\/lib\/discovery\/remote|@\/lib\/native-api|@\/lib\/agents\/live\/api-client)["']/;
const forbiddenEnv = /DATABASE_URL|AGENTS_DATABASE_URL|PAIRFI_NATIVE_API_TOKEN|PAIRFI_DISCOVERY_API_TOKEN|PAIRFI_AGENTS_API_TOKEN|PRIVY_JWKS_URL|PRIVY_VERIFICATION_KEY/;
const clientFiles: string[] = [];
function walk(dir: string) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const path = join(dir, name);
    const info = statSync(path);
    if (info.isDirectory()) walk(path);
    else if (/\.(ts|tsx|mjs|js|jsx)$/.test(name)) {
      const text = readFileSync(path, "utf8");
      if (/^\s*["']use client["']/m.test(text.split("\n").slice(0, 30).join("\n"))) clientFiles.push(path);
    }
  }
}
for (const dir of ["app", "components", "hooks", "lib"]) walk(join(root, dir));
assert.ok(clientFiles.length > 10);
function isTypeOnlyImport(clause: string): boolean {
  const trimmed = clause.trim();
  if (trimmed.startsWith("type ")) return true;
  const named = trimmed.match(/^\{([\s\S]*)\}$/);
  if (!named) return false;
  const parts = named[1].split(",").map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((part) => part.startsWith("type "));
}
const seen = new Set<string>();
const queue = [...clientFiles];
while (queue.length) {
  const path = queue.pop()!;
  if (seen.has(path)) continue;
  seen.add(path);
  const text = readFileSync(path, "utf8");
  const rel = relative(root, path);
  const isClient = clientFiles.includes(path);
  const serverAction = !isClient && /^\s*["']use server["']/m.test(text.split("\n").slice(0, 15).join("\n"));
  if (isClient) {
    assert.doesNotMatch(text, forbiddenEnv, rel);
    assert.doesNotMatch(text, /NEXT_PUBLIC_[A-Z0-9_]*(TOKEN|SECRET|DATABASE|JWKS|PRIVATE)/, rel);
  }
  if (serverAction) continue;
  for (const match of text.matchAll(/import\s+([\s\S]*?)\s+from\s+["'](@\/[^"']+|\.\.?\/[^"']+)["']/g)) {
    if (isTypeOnlyImport(match[1])) continue;
    assert.doesNotMatch(match[0], forbiddenImport, rel);
    const spec = match[2];
    if (spec.startsWith("@/")) {
      const base = join(root, spec.slice(2));
      for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
        try {
          statSync(candidate);
          queue.push(candidate);
          break;
        } catch { /* next candidate */ }
      }
    }
  }
}
passed(`browser import graph (${clientFiles.length} client entries)`);

assert.equal(read("docs/market-terminal/preview-rc/HOSTED_ACCEPTANCE_HANDOFF.md").includes("blockchain transactions: ZERO"), true);
assert.match(read("docs/market-terminal/preview-rc/RELEASE_ROLLBACK_MANIFEST.md"), /do not push/i);
const provenance = read("docs/market-terminal/preview-rc/RUNTIME_PROVENANCE.md");
assert.match(provenance, /f55c4526065ae36ce7bd33dcb6193bffbf5014b7/);
assert.match(provenance, /SUPERSEDED — DO NOT DEPLOY/);
assert.match(provenance, /0f350d376a3c42af12b0b2fa964719acd680f71d/);
assert.match(provenance, /integration\/pairfi-terminal-next-preview-rc2-assembly/);
assert.equal(manifest.branch, "integration/pairfi-terminal-next-preview-rc2-assembly");
passed("hosted acceptance handoff remains zero-transaction");

console.log("terminal-next preview RC static contract passed");
