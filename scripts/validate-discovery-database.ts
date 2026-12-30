/**
 * Discovery database split. No Postgres server, dump, or chain indexing.
 * pairfi_discovery is accepted. Other database names and the native/agents URLs are refused.
 * VERCEL=1 throws before a socket.
 */
import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";
import { readFileSync } from "node:fs";

const opened: string[] = [];
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: Parameters<net.Socket["connect"]>) {
  opened.push("connect");
  return originalConnect.apply(this, args);
} as typeof net.Socket.prototype.connect;
const originalLookup = dns.lookup;
dns.lookup = function (this: unknown, hostname: string, ...args: unknown[]) {
  opened.push(`lookup:${hostname}`);
  return (originalLookup as (...all: unknown[]) => unknown).call(this, hostname, ...args);
} as typeof dns.lookup;

const saved = { ...process.env };
const accepted = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_discovery";

function clearDatabaseEnv() {
  for (const key of Object.keys(process.env)) {
    if (key.includes("DATABASE") || key === "VERCEL" || key === "PAIRFI_LOCAL_DISCOVERY_CATALOG" || key === "PAIRFI_PUBLIC_WEB_RUNTIME" || key.startsWith("AWS_") || key.startsWith("ECS_") || key === "LAMBDA_TASK_ROOT") {
      delete process.env[key];
    }
  }
}

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in saved)) delete process.env[key];
  }
  Object.assign(process.env, saved);
}

async function main() {
  const { discoveryDatabaseUrl, prisma, setDiscoveryDatabaseForTests } = await import("../lib/discovery/db");
  assert.equal(opened.length, 0, "importing the discovery client opened a socket");
  try {
    clearDatabaseEnv();
    process.env.VERCEL = "1";
    process.env.DISCOVERY_DATABASE_URL = accepted;
    process.env.DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_native_46630";
    process.env.AGENTS_DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_agents";
    process.env.PAIRFI_NATIVE_DATABASE_URL = process.env.DATABASE_URL;
    const started = Date.now();
    assert.throws(() => discoveryDatabaseUrl(), /Hosted Preview cannot open DISCOVERY_DATABASE_URL/);
    assert.throws(() => prisma.discoveredMarket.findFirst(), /Hosted Preview cannot open DISCOVERY_DATABASE_URL/);
    assert.ok(Date.now() - started < 200, "VERCEL=1 waited on a database socket");
    assert.equal(opened.length, 0);
    console.log("PASS VERCEL=1 opens nothing");

    clearDatabaseEnv();
    process.env.DISCOVERY_DATABASE_URL = accepted;
    process.env.DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_native_46630";
    process.env.AGENTS_DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_agents";
    process.env.PAIRFI_NATIVE_DATABASE_URL = process.env.DATABASE_URL;
    assert.equal(discoveryDatabaseUrl(), accepted);
    assert.equal(new URL(discoveryDatabaseUrl()).pathname, "/pairfi_discovery");
    assert.equal(discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: "postgres://127.0.0.1:1/pairfi_discovery" }), "postgres://127.0.0.1:1/pairfi_discovery");
    assert.equal(opened.length, 0);
    console.log("PASS pairfi_discovery accepted");

    const localCatalog = "postgresql://pairfi_evidence_read:secret@127.0.0.1:5432/pairfi";
    const localOptIn = { PAIRFI_LOCAL_DISCOVERY_CATALOG: "pairfi" };
    clearDatabaseEnv();
    process.env.DISCOVERY_DATABASE_URL = localCatalog;
    assert.throws(() => discoveryDatabaseUrl(), /Refusing pairfi/);
    assert.throws(() => prisma.discoveredMarket.findFirst(), /Refusing pairfi/);
    assert.equal(discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog, ...localOptIn }), localCatalog);
    process.env.PAIRFI_LOCAL_DISCOVERY_CATALOG = "pairfi";
    assert.equal(discoveryDatabaseUrl(), localCatalog);
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read:secret@example.com:5432/pairfi", ...localOptIn }),
      /Refusing example.com/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read:secret@localhost:5432/pairfi", ...localOptIn }),
      /Refusing localhost/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read:secret@127.0.0.1:5433/pairfi", ...localOptIn }),
      /Refusing 5433/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog, ...localOptIn, NODE_ENV: "production" }),
      /refused in production/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog, ...localOptIn, VERCEL: "1" }),
      /Hosted Preview cannot open DISCOVERY_DATABASE_URL/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog, ...localOptIn, PAIRFI_PUBLIC_WEB_RUNTIME: "1" }),
      /hosted runtimes/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({
        DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read:secret@127.0.0.1:5432/pairfi_native_46630",
        ...localOptIn,
      }),
      /Refusing pairfi_native_46630/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog, DATABASE_URL: localCatalog, ...localOptIn }),
      /separate from DATABASE_URL/,
    );
    assert.equal(opened.length, 0);
    console.log("PASS local pairfi requires opt-in, loopback port 5432, and a non-production runtime");

    clearDatabaseEnv();
    process.env.DATABASE_URL = accepted;
    process.env.AGENTS_DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_agents";
    assert.throws(() => discoveryDatabaseUrl(), /DISCOVERY_DATABASE_URL is not configured/);
    assert.throws(() => prisma.discoveredAsset.count(), /DISCOVERY_DATABASE_URL is not configured/);
    console.log("PASS DATABASE_URL refused");

    clearDatabaseEnv();
    process.env.DISCOVERY_DATABASE_URL = accepted;
    process.env.DATABASE_URL = accepted;
    assert.throws(() => discoveryDatabaseUrl(), /separate from DATABASE_URL/);
    console.log("PASS shared DATABASE_URL refused");

    clearDatabaseEnv();
    process.env.AGENTS_DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:1/pairfi_agents";
    assert.throws(() => discoveryDatabaseUrl(), /DISCOVERY_DATABASE_URL is not configured/);
    process.env.DISCOVERY_DATABASE_URL = process.env.AGENTS_DATABASE_URL;
    assert.throws(() => discoveryDatabaseUrl(), /separate from AGENTS_DATABASE_URL/);
    process.env.DISCOVERY_DATABASE_URL = accepted;
    process.env.AGENTS_DATABASE_URL = accepted;
    assert.throws(() => discoveryDatabaseUrl(), /separate from AGENTS_DATABASE_URL/);
    console.log("PASS AGENTS_DATABASE_URL refused");

    for (const name of ["pairfi_native_46630", "pairfi_agents", "pairfi_discovery_storage", "postgres"]) {
      clearDatabaseEnv();
      process.env.DISCOVERY_DATABASE_URL = `postgresql://pairfi:secret@127.0.0.1:1/${name}`;
      assert.throws(() => discoveryDatabaseUrl(), new RegExp(`Refusing ${name}`));
      assert.throws(() => prisma.discoveryIndexerState.findUnique({ where: { id: "x" } }), new RegExp(`Refusing ${name}`));
      console.log(`PASS ${name} refused`);
    }

    clearDatabaseEnv();
    process.env.DISCOVERY_DATABASE_URL = accepted;
    process.env.PAIRFI_NATIVE_DATABASE_URL = accepted;
    assert.throws(() => discoveryDatabaseUrl(), /separate from native storage/);
    console.log("PASS native database URL refused");

    const env = process.env as Record<string, string | undefined>;
    const previousNodeEnv = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      assert.throws(() => setDiscoveryDatabaseForTests(null), /refused in production/);
    } finally {
      if (previousNodeEnv == null) delete env.NODE_ENV;
      else env.NODE_ENV = previousNodeEnv;
    }

    const source = readFileSync("lib/discovery/db.ts", "utf8");
    assert.match(source, /max: 4/);
    assert.match(source, /connectionTimeoutMillis: 4000/);
    assert.match(readFileSync("lib/discovery/queries-local.ts", "utf8"), /discoveryStatus\(\)[\s\S]{0,400}\$transaction/);
    assert.doesNotMatch(source, /nativeDatabaseUrl|from ["']@\/lib\/db["']|env\.DATABASE_URL\s*\|\|/);
    assert.ok(source.indexOf('env.VERCEL === "1"') < source.indexOf("new PrismaPg"));
    const native = readFileSync("lib/db.ts", "utf8");
    assert.match(native, /nativeDatabaseUrl/);
    assert.match(native, /VERCEL === "1"/);
    for (const path of [
      "indexer/discovery/index.ts",
      "lib/discovery/live-catalog-db.ts",
      "lib/discovery/persist.ts",
      "lib/discovery/storage.ts",
      "lib/discovery/live-storage.ts",
      "lib/discovery/on-demand.ts",
    ]) {
      const text = readFileSync(path, "utf8");
      assert.match(text, /@\/lib\/discovery\/db/);
      assert.doesNotMatch(text, /from ["']@\/lib\/db["']/);
    }
    assert.match(readFileSync("indexer/discovery/index.ts", "utf8"), /discoveryDatabaseUrl\(\)/);
    assert.equal(opened.length, 0);
    console.log("PASS discovery catalog uses its own client and missing tables do not fall back");
  } finally {
    restoreEnv();
    net.Socket.prototype.connect = originalConnect;
    dns.lookup = originalLookup;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
