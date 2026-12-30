/**
 * Assert local Discovery reads and indexer writes resolve to database name pairfi_discovery.
 *
 * No socket. Credentials are optional. When DISCOVERY_DATABASE_URL is unset, only the
 * resolver and source wiring are checked. When it is set, the same resolver is applied
 * to the process environment and the database name is printed. This script never connects.
 *
 * Does not run ingest, DISCOVERY_ONCE, backfill, shard, or any RPC. See
 * docs/market-terminal/OPS-GATED.md — APPROVED ONE-SHOT remains operator-gated.
 *
 * Exact env for a future AWS-writer ONE-SHOT (documented only; not executed here):
 *   DISCOVERY_ONCE=1
 *   DISCOVERY_DATABASE_URL=postgresql://…/pairfi_discovery   (writer host; never on VERCEL=1)
 *   ROBINHOOD_MAINNET_RPC_URL=…                              (rotated private RPC; chain 4663)
 *   # optional: ROBINHOOD_MAINNET_RPC_FALLBACK_URL, DISCOVERY_POLL_MS, DISCOVERY_END_BLOCK
 *   # must be unset: RAILWAY_ENVIRONMENT, RAILWAY_PROJECT_ID (they disable once-mode)
 *   # operator sentence must contain the literal phrase APPROVED ONE-SHOT
 *   Command when approved: DISCOVERY_ONCE=1 pnpm discovery:indexer
 *
 * Run: node --import tsx scripts/discovery-read-write-preflight.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agentsDatabaseUrl } from "@/lib/agents/db";
import { discoveryDatabaseUrl } from "@/lib/discovery/db";

const READ_URL = "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_discovery";
const NATIVE_URL = "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_native_46630";
const AGENTS_URL = "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_agents";

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname).replace(/^\/+/, "");
}

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function main() {
  const resolved = discoveryDatabaseUrl({
    DISCOVERY_DATABASE_URL: READ_URL,
    DATABASE_URL: NATIVE_URL,
    AGENTS_DATABASE_URL: AGENTS_URL,
    PAIRFI_NATIVE_DATABASE_URL: NATIVE_URL,
  });
  assert.equal(databaseName(resolved), "pairfi_discovery");
  assert.equal(resolved, READ_URL);

  assert.throws(
    () => discoveryDatabaseUrl({ VERCEL: "1", DISCOVERY_DATABASE_URL: READ_URL }),
    /Hosted Preview cannot open DISCOVERY_DATABASE_URL/,
  );
  assert.throws(
    () => discoveryDatabaseUrl({
      DISCOVERY_DATABASE_URL: NATIVE_URL,
      DATABASE_URL: "postgresql://pairfi:secret@127.0.0.1:5432/other",
    }),
    /Refusing pairfi_native_46630/,
  );
  assert.throws(
    () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: READ_URL, DATABASE_URL: READ_URL }),
    /separate from DATABASE_URL/,
  );
  assert.throws(
    () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: AGENTS_URL, AGENTS_DATABASE_URL: AGENTS_URL }),
    /separate from AGENTS_DATABASE_URL/,
  );

  const queriesLocal = read("lib/discovery/queries-local.ts");
  assert.match(queriesLocal, /import \{ prisma \} from "@\/lib\/discovery\/db"/);
  assert.match(queriesLocal, /import \{ prisma as nativePrisma \} from "@\/lib\/db"/);
  assert.match(queriesLocal, /nativePrisma\.token\.findUnique/);
  assert.match(queriesLocal, /nativePrisma\.protocolState\.findUnique/);
  assert.doesNotMatch(queriesLocal, /prisma\.token\.|prisma\.protocolState\./);

  const markets = read("lib/home/markets.ts");
  assert.match(markets, /import \{ prisma as discoveryPrisma \} from "@\/lib\/discovery\/db"/);
  assert.match(markets, /import \{ prisma \} from "@\/lib\/db"/);
  assert.match(markets, /discoveryPrisma\.\$transaction/);
  assert.match(markets, /discoveryDb\.discoveredMarket\.findMany/);
  assert.match(markets, /nativeDb\.pair\.findMany/);
  assert.doesNotMatch(markets, /from "@\/lib\/agents\/db"/);

  const indexer = read("indexer/discovery/index.ts");
  assert.match(indexer, /discoveryDatabaseUrl\(\)/);
  assert.match(indexer, /from "@\/lib\/discovery\/db"/);
  assert.match(indexer, /onceModeShouldStop/);
  assert.match(indexer, /prisma\.\$disconnect/);
  assert.match(indexer, /const venues: LiveVenueId\[\] = \["uniswap-v4", "uniswap-v2"\]/);
  assert.equal(indexer.includes("uniswap-v3"), false);
  assert.match(indexer, /liveWindowIsComplete/);
  assert.match(indexer, /skipCandles: catchUp/);
  assert.match(indexer, /skipSwaps: catchUp/);
  assert.doesNotMatch(indexer, /from "@\/lib\/db"/);
  for (const path of [
    "indexer/discovery/backfill.ts",
    "indexer/discovery/shard.ts",
  ]) {
    const source = read(path);
    assert.match(source, /discoveryDatabaseUrl\(\)/, path);
    assert.match(source, /DISCOVERY_ONCE belongs to pnpm discovery:indexer/, path);
    assert.match(source, /from "@\/lib\/discovery\/db"/, path);
    assert.doesNotMatch(source, /from "@\/lib\/db"/, path);
  }
  for (const path of [
    "lib/discovery/persist.ts",
    "lib/discovery/live-storage.ts",
    "lib/discovery/storage.ts",
  ]) {
    const source = read(path);
    assert.match(source, /from "@\/lib\/discovery\/db"/, path);
    assert.doesNotMatch(source, /from "@\/lib\/db"/, path);
  }

  if (process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true") {
    throw new Error(
      "REFUSE DISCOVERY_ONCE is set. This preflight is no-socket and must not run under a gated ONE-SHOT env. Unset DISCOVERY_ONCE (see OPS-GATED.md).",
    );
  }
  if (process.env.VERCEL === "1") {
    throw new Error("REFUSE VERCEL=1 cannot open Discovery writer paths; this preflight documents local/AWS identity only.");
  }

  const db = read("lib/discovery/db.ts");
  assert.match(db, /const REQUIRED_DATABASE = "pairfi_discovery"/);
  assert.match(db, /PAIRFI_LOCAL_DISCOVERY_CATALOG/);
  assert.doesNotMatch(db, /isLoopbackCatalog/);
  assert.match(db, /env\.VERCEL === "1"/);
  assert.ok(db.indexOf('env.VERCEL === "1"') < db.indexOf("new PrismaPg"));
  const localCatalog = "postgresql://pairfi_evidence_read:secret@127.0.0.1:5432/pairfi";
  assert.throws(() => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog }), /Refusing pairfi/);
  assert.equal(
    discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: localCatalog, PAIRFI_LOCAL_DISCOVERY_CATALOG: "pairfi" }),
    localCatalog,
  );
  assert.throws(
    () => discoveryDatabaseUrl({
      DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read:secret@10.0.0.8:5432/pairfi",
      PAIRFI_LOCAL_DISCOVERY_CATALOG: "pairfi",
    }),
    /Refusing 10\.0\.0\.8/,
  );
  assert.throws(
    () => discoveryDatabaseUrl({
      DISCOVERY_DATABASE_URL: localCatalog,
      PAIRFI_LOCAL_DISCOVERY_CATALOG: "pairfi",
      NODE_ENV: "production",
    }),
    /production/,
  );

  const loader = read("lib/intel/loader.ts");
  assert.match(loader, /import\("@\/lib\/discovery\/db"\)/);
  assert.match(loader, /import\("@\/lib\/db"\)/);
  assert.match(loader, /discovery\.discoveredAsset\.findUnique/);
  assert.match(loader, /discovery\.discoveredMarket\.findMany/);
  assert.match(loader, /discovery\.discoveredSwap\.findMany/);
  assert.match(loader, /discovery\.discoveredCandle\.findMany/);
  assert.match(loader, /discovery\.liquiditySnapshot\.findMany/);
  assert.match(loader, /native\.token\.findUnique/);
  assert.match(loader, /VERCEL === "1"/);
  assert.doesNotMatch(loader, /prisma\.discovered(?:Asset|Market|Swap|Candle)|prisma\.liquiditySnapshot/);

  const history = read("lib/intel/terminal/history.ts");
  assert.match(history, /VERCEL === "1" \|\| oracleConfigured\(\)/);
  assert.match(history, /import\("@\/lib\/discovery\/db"\)/);
  assert.match(history, /prisma\.discoveredCandle\.findMany/);
  assert.match(history, /prisma\.discoveredSwap\.findMany/);
  assert.match(history, /oracleRead/);
  assert.doesNotMatch(history, /from "@\/lib\/db"/);
  assert.doesNotMatch(history, /import\("@\/lib\/db"\)/);

  assert.equal(databaseName(agentsDatabaseUrl({ AGENTS_DATABASE_URL: AGENTS_URL })), "pairfi_agents");
  assert.throws(
    () => agentsDatabaseUrl({ AGENTS_DATABASE_URL: "postgresql://pairfi:secret@127.0.0.1:5432/postgres" }),
    /Agents database must be pairfi_agents/,
  );
  assert.throws(
    () => agentsDatabaseUrl({ AGENTS_DATABASE_URL: READ_URL }),
    /separate from native and discovery storage/,
  );

  const configured = process.env.DISCOVERY_DATABASE_URL?.trim();
  if (!configured) {
    console.log("PASS resolution logic; DISCOVERY_DATABASE_URL unset; no connection attempted");
    return;
  }
  const live = discoveryDatabaseUrl();
  const name = databaseName(live);
  if (name === "pairfi") {
    const parsed = new URL(live);
    assert.equal(parsed.hostname, "127.0.0.1");
    assert.equal(parsed.port, "5432");
    assert.equal(process.env.PAIRFI_LOCAL_DISCOVERY_CATALOG, "pairfi");
    assert.notEqual(process.env.NODE_ENV, "production");
    assert.notEqual(process.env.VERCEL, "1");
    console.log("PASS configured DISCOVERY_DATABASE_URL name=pairfi host=127.0.0.1 port=5432 explicit local opt-in; no connection attempted");
    return;
  }
  assert.equal(name, "pairfi_discovery");
  const host = new URL(live).hostname;
  const loopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
  console.log(`PASS configured DISCOVERY_DATABASE_URL name=pairfi_discovery host=${host} loopback=${loopback}; no connection attempted`);
}

main();
