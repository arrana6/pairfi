/**
 * Hosted Preview (VERCEL=1) host boundaries for auth/config + DB URL refusal.
 * No network, no Postgres sockets, no Vercel env mutation, no trading unlock.
 *
 * Run: node --import tsx scripts/validate-preview-host-boundaries.ts
 */
import assert from "node:assert/strict";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import net from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const read = (path: string) => readFileSync(`${root}/${path}`, "utf8");

const FORBIDDEN_PREVIEW_DB = ["DISCOVERY_DATABASE_URL", "AGENTS_DATABASE_URL"] as const;
const REQUIRED_PREVIEW_NAMES = [
  "NEXT_PUBLIC_CHAIN_ID",
  "NEXT_PUBLIC_PRIVY_APP_ID",
  "PRIVY_JWKS_URL",
  "PAIRFI_DISCOVERY_API_URL",
  "PAIRFI_DISCOVERY_API_TOKEN",
  "PAIRFI_NATIVE_API_URL",
  "PAIRFI_NATIVE_API_TOKEN",
] as const;
const OPTIONAL_AGENTS_PREVIEW_NAMES = ["PAIRFI_AGENTS_API_URL", "PAIRFI_AGENTS_API_TOKEN"] as const;

const opened: string[] = [];
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: Parameters<typeof net.Socket.prototype.connect>) {
  opened.push("connect");
  return originalConnect.apply(this, args);
} as typeof net.Socket.prototype.connect;
const originalLookup = dns.lookup;
dns.lookup = function (this: unknown, hostname: string, ...args: unknown[]) {
  opened.push(`lookup:${hostname}`);
  return (originalLookup as (...all: unknown[]) => unknown).call(this, hostname, ...args);
} as typeof dns.lookup;

const savedEnv = { ...process.env };

function clearDatabaseEnv() {
  for (const key of Object.keys(process.env)) {
    if (key.includes("DATABASE") || key === "VERCEL") delete process.env[key];
  }
}

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
}

function assertNoSocket(label: string) {
  assert.equal(opened.length, 0, `${label} opened a socket or DNS lookup: ${opened.join(",")}`);
}

function assertVercelGateBeforePrisma(source: string, label: string) {
  const vercelIdx = source.indexOf('env.VERCEL === "1"');
  const vercelProcessIdx = source.indexOf('process.env.VERCEL === "1"');
  const gateIdx = vercelIdx >= 0 ? vercelIdx : vercelProcessIdx;
  assert.ok(gateIdx >= 0, `${label} must refuse VERCEL=1`);
  const prismaIdx = source.indexOf("new PrismaPg");
  assert.ok(prismaIdx >= 0, `${label} must construct PrismaPg for local paths`);
  assert.ok(gateIdx < prismaIdx, `${label} must throw on VERCEL=1 before PrismaPg`);
}

async function assertUrlResolversRefuseHosted() {
  clearDatabaseEnv();
  process.env.VERCEL = "1";
  process.env.DISCOVERY_DATABASE_URL = "postgresql://fixture:fixture@127.0.0.1:1/pairfi_discovery";
  process.env.AGENTS_DATABASE_URL = "postgresql://fixture:fixture@127.0.0.1:1/pairfi_agents";
  process.env.DATABASE_URL = "postgresql://fixture:fixture@127.0.0.1:1/pairfi_native_46630";
  process.env.PAIRFI_NATIVE_DATABASE_URL = process.env.DATABASE_URL;

  process.env.INTELLIGENCE_DATABASE_URL = "postgresql://pairfi_evidence@127.0.0.1:1/pairfi_evidence_dev";
  const { discoveryDatabaseUrl } = await import("../lib/discovery/db");
  const { agentsDatabaseUrl } = await import("../lib/agents/db");
  const { intelligenceDatabaseUrl } = await import("../lib/intelligence/evidence/database");
  const { discoveryReadUrl } = await import("../lib/intelligence/evidence/discovery-read");

  const started = Date.now();
  assert.throws(() => discoveryDatabaseUrl(), /Hosted Preview cannot open DISCOVERY_DATABASE_URL/);
  assert.throws(() => agentsDatabaseUrl(), /Hosted Preview cannot open AGENTS_DATABASE_URL/);
  assert.throws(() => intelligenceDatabaseUrl(), /Hosted Preview cannot open the investigation database/);
  assert.throws(() => discoveryReadUrl(), /Hosted Preview cannot open the Discovery database/);
  assert.ok(Date.now() - started < 200, "VERCEL=1 URL resolvers waited on a database");
  assertNoSocket("VERCEL=1 URL resolvers");
  console.log("PASS VERCEL=1 URL resolvers refuse Discovery, Agents, and Evidence DB before any socket");
}

function assertOwnedModulesNeverLoadDbUrls() {
  for (const path of [
    "lib/auth/privy-session.ts",
    "lib/auth/session-sync.ts",
    "app/api/auth/session/route.ts",
    "app/api/config/route.ts",
  ]) {
    const source = read(path);
    for (const name of FORBIDDEN_PREVIEW_DB) {
      assert.doesNotMatch(source, new RegExp(`process\\.env\\.${name}|env\\.${name}`), `${path} must not load ${name}`);
    }
  }
  console.log("PASS auth/config modules never load DISCOVERY_DATABASE_URL or AGENTS_DATABASE_URL");
}

function assertAuthFailClosedForAgentsBoundaries() {
  const session = read("app/api/auth/session/route.ts");
  assert.match(session, /verifyPrivySession/);
  assert.match(session, /Sign in required/);
  assert.match(session, /Invalid origin/);
  assert.match(session, /sessionCookieSecure|VERCEL === "1"/);
  assert.match(session, /sameSite:\s*"strict"/);
  assert.match(session, /httpOnly:\s*true/);

  const privy = read("lib/auth/privy-session.ts");
  assert.match(privy, /OWNER_SESSION_IDENTITY_SOURCE/);
  assert.match(privy, /x-pairfi-agent-owner/);
  assert.match(privy, /return null/);
  assert.match(privy, /PRIVY_JWKS_URL/);
  assert.match(privy, /NEXT_PUBLIC_PRIVY_APP_ID/);

  const owner = read("lib/agents/definitions/owner.ts");
  assert.match(owner, /USER_SESSION_COOKIE/);
  assert.match(owner, /verifyPrivySession/);
  assert.doesNotMatch(owner, /x-pairfi-agent-owner|x-owner-id|headers\(\)\.get\(["']wallet/);
  assert.match(owner, /return null/);

  for (const path of [
    "app/api/agents/my/[id]/feedback/route.ts",
    "app/api/agents/notifications/route.ts",
    "app/api/agents/notifications/[id]/route.ts",
  ]) {
    const source = read(path);
    assert.match(source, /readAgentOwnerId/);
    assert.match(source, /Sign in required/);
    assert.match(source, /401/);
    assert.ok(
      source.indexOf("readAgentOwnerId") < source.indexOf("agentsApiConfigured") ||
        source.indexOf("readAgentOwnerId") < source.indexOf("recordOwnerFeedback") ||
        source.indexOf("readAgentOwnerId") < source.indexOf("listNotifications") ||
        source.indexOf("readAgentOwnerId") < source.indexOf("readNotification"),
      `${path} must resolve owner session before agents API/DB work`,
    );
  }
  console.log("PASS auth/session fail-closed for agents feedback/notifications boundaries");
}

function assertTradingLockRemainsEnforced() {
  const config = read("app/api/config/route.ts");
  assert.match(config, /stampHostedConfigResponse/);
  assert.match(config, /previewLockTrading|hosted trading lock/i);
  assert.doesNotMatch(config, /previewLockTrading:\s*false/);
  assert.doesNotMatch(config, /PAIRFI_PREVIEW_LOCK_TRADING.*false.*unlock|unlock.*trading/i);

  const nextConfig = read("next.config.ts");
  assert.match(nextConfig, /NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK/);
  assert.match(nextConfig, /VERCEL === "1"/);
  assert.match(nextConfig, /"true"/);

  const lock = read("lib/preview/hosted-trading-lock.ts");
  assert.match(lock, /stampHostedConfigResponse/);
  assert.match(lock, /previewLockTrading:\s*true/);
  console.log("PASS /api/config keeps hosted trading lock stamped (no unlock)");
}

function assertEnvExampleScrubbed() {
  const example = read(".env.example");
  assert.doesNotMatch(example, /postgresql:\/\/[^:\s]+:[^@\s]+@/);
  assert.doesNotMatch(example, /redis:\/\/[^:\s]+:[^@\s]+@/);
  assert.doesNotMatch(example, /0x[a-fA-F0-9]{40}/);
  assert.doesNotMatch(example, /change-me-to-a-long-random-string/);
  assert.doesNotMatch(example, /sk_[a-zA-Z0-9]+|Bearer [A-Za-z0-9._\-]{16,}/);

  for (const name of REQUIRED_PREVIEW_NAMES) {
    assert.match(example, new RegExp(name));
  }
  for (const name of OPTIONAL_AGENTS_PREVIEW_NAMES) {
    assert.match(example, new RegExp(name));
  }
  for (const name of FORBIDDEN_PREVIEW_DB) {
    assert.match(example, new RegExp(`FORBIDDEN[\\s\\S]*${name}|${name}[\\s\\S]*FORBIDDEN`));
  }
  assert.match(example, /VERCEL=1/);
  assert.match(example, /operator approval|operator-approved/i);
  console.log("PASS .env.example scrubbed; Preview var NAMES documented; no secret-shaped values");
}

async function main() {
  opened.length = 0;
  try {
    assertVercelGateBeforePrisma(read("lib/discovery/db.ts"), "lib/discovery/db.ts");
    assertVercelGateBeforePrisma(read("lib/agents/db.ts"), "lib/agents/db.ts");
    const evidenceDb = read("lib/intelligence/evidence/database.ts");
    const evidenceRead = read("lib/intelligence/evidence/discovery-read.ts");
    assert.ok(evidenceDb.indexOf('env.VERCEL === "1"') < evidenceDb.indexOf("new pg.Pool"));
    assert.ok(evidenceRead.indexOf('env.VERCEL === "1"') < evidenceRead.indexOf("new pg.Pool"));
    console.log("PASS source: Discovery/Agents DB modules refuse VERCEL=1 before PrismaPg");
    console.log("PASS source: Evidence and Discovery-read pools stay behind the VERCEL=1 gate");

    await assertUrlResolversRefuseHosted();
    assertOwnedModulesNeverLoadDbUrls();
    assertAuthFailClosedForAgentsBoundaries();
    assertTradingLockRemainsEnforced();
    assertEnvExampleScrubbed();

    assertNoSocket("validator complete");
    console.log("PASS validate-preview-host-boundaries (no sockets, no unlock, no Vercel mutation)");
  } finally {
    restoreEnv();
    net.Socket.prototype.connect = originalConnect;
    dns.lookup = originalLookup;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
