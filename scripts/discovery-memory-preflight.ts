/** Read-only Oracle preflight. Never imports the live loop or persistence entry points. */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type DiscoveredAsset, type DiscoveredMarket } from "@/lib/generated/prisma/client";
import { MemoryDiscoveryStore, cloneHydratedStore } from "@/lib/discovery/engine";
import { catalogAsset, catalogMarket } from "@/lib/discovery/catalog-records";
import { startLiveStores, LIVE_CACHE_LIMITS } from "@/lib/discovery/live-catalog";
import type { ResolvedTokenMetadata } from "@/lib/discovery/types";
import { formatRpcError } from "@/lib/discovery/rpc";
import type { PublicClient } from "viem";

export function crashDiscoveryMemoryPreflight(error: unknown): void {
  console.error(formatRpcError(error));
}

/** Open the writer client for --dry-live and fail closed unless RPC reports chain 4663. */
export async function openDiscoveryMemoryDryLiveClient(hooks: {
  createClient?: () => PublicClient;
} = {}): Promise<PublicClient> {
  const { assertDiscoveryWriterRpcChain, createDiscoveryClient } = await import("@/lib/discovery/live");
  const client = (hooks.createClient ?? createDiscoveryClient)();
  await assertDiscoveryWriterRpcChain(client);
  return client;
}

function hostMemory() {
  if (!fs.existsSync("/proc/meminfo")) return undefined;
  const values = Object.fromEntries([...fs.readFileSync("/proc/meminfo", "utf8").matchAll(/^(\w+):\s+(\d+)/gm)].map(m => [m[1], Number(m[2]) * 1024]));
  return { total: values.MemTotal, available: values.MemAvailable, used: values.MemTotal - values.MemAvailable,
    swapUsed: values.SwapTotal - values.SwapFree };
}

async function main() {
  const started = performance.now();
  const config = process.env.DISCOVERY_PREFLIGHT_CONFIG;
  if (config) Object.assign(process.env, JSON.parse(fs.readFileSync(config, "utf8")));
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || !["5432", "55433"].includes(url.port) || url.pathname !== "/pairfi_discovery") {
    throw new Error("Preflight only permits the local Oracle discovery database");
  }
  // Every connection is read-only at the PostgreSQL session level, including reconnects.
  const pool = new Pool({ connectionString: url.toString(), max: 1, application_name: "pairfi-memory-readonly",
    options: "-c default_transaction_read_only=on -c statement_timeout=30000", connectionTimeoutMillis: 15_000 });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  (globalThis as unknown as { prisma: PrismaClient }).prisma = db;
  const stages: unknown[] = [];
  const sample = (stage: string, details: Record<string, unknown> = {}) => {
    global.gc?.();
    const row = { stage, ms: Math.round(performance.now() - started), ...process.memoryUsage(), host: hostMemory(), ...details };
    stages.push(row); console.log(JSON.stringify(row));
  };
  try {
    const readonly = await pool.query("SHOW default_transaction_read_only");
    if (readonly.rows[0].default_transaction_read_only !== "on") throw new Error("Read-only session required");
    const { liveCatalogReader } = await import("@/lib/discovery/live-catalog-db");
    sample("modules-and-db");
    if (process.argv.includes("--profile-legacy")) {
      // Reproduce the previous paged hydrate + both all-venue clones on the Mac only.
      if (url.port !== "55433") throw new Error("Legacy allocation profiling is Mac-only");
      const hydrated = new MemoryDiscoveryStore();
      let after: string | undefined;
      for (;;) {
        const rows: DiscoveredAsset[] = await db.discoveredAsset.findMany({ where: { chainId: 4663, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: "asc" }, take: 500 });
        if (!rows.length) break;
        for (const row of rows) hydrated.upsertAsset(catalogAsset(row));
        after = rows.at(-1)!.id;
      }
      sample("legacy-assets", { assets: hydrated.assets.size });
      after = undefined;
      for (;;) {
        const rows: DiscoveredMarket[] = await db.discoveredMarket.findMany({ where: { chainId: 4663, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: "asc" }, take: 500 });
        if (!rows.length) break;
        for (const row of rows) hydrated.upsertMarket(catalogMarket(row));
        after = rows.at(-1)!.id;
      }
      sample("legacy-markets", { markets: hydrated.markets.size });
      hydrated.clearDirty(); sample("legacy-clear-dirty");
      const v4 = cloneHydratedStore(hydrated); sample("legacy-v4-clone");
      const v2 = cloneHydratedStore(hydrated); sample("legacy-v2-clone");
      const metadata = [v4, v2].map(store => {
        const map = new Map<string, ResolvedTokenMetadata>();
        for (const a of store.assets.values()) map.set(a.normalizedAddress, { name: a.name, symbol: a.symbol,
          decimals: a.decimals, totalSupply: a.totalSupply, status: a.metadataStatus, error: a.metadataError });
        return map;
      });
      sample("legacy-metadata", { entries: metadata.map(map => map.size) });
      const pairs = new Set([...v2.markets.values()].filter(m => m.venueId === "uniswap-v2").map(m => m.poolAddress));
      sample("legacy-v2-pair-map", { pairs: pairs.size, rollingMetrics: 0, swaps: v4.swaps.size + v2.swaps.size });
      // Keep all old startup consumers live through the last measurement.
      console.log(JSON.stringify({ retained: hydrated.markets.size + v4.markets.size + v2.markets.size + metadata.reduce((n, m) => n + m.size, 0) + pairs.size }));
    } else {
      const stores = await startLiveStores(4663, liveCatalogReader(4663));
      const { createDiscoveryEngine } = await import("@/lib/discovery/live");
      // Construct both real engines without allowing an RPC operation in preflight.
      const noRpc = new Proxy({}, { get() { throw new Error("RPC is forbidden in startup preflight"); } });
      const engines = Object.values(stores).map(store => createDiscoveryEngine(store, noRpc as Parameters<typeof createDiscoveryEngine>[1]));
      sample("startup-complete", { limits: LIVE_CACHE_LIMITS, stores: Object.values(stores).map(s => ({ venue: s.venue, markets: s.markets.size, assets: s.assets.size, checkpoints: s.checkpoints.size })), engines: engines.length });
      // Exercise indexed lazy lookups against the real catalog; no engine/persistence writes.
      for (const store of Object.values(stores)) {
        const rows: DiscoveredMarket[] = await db.discoveredMarket.findMany({ where: { chainId: 4663, venueId: store.venue }, orderBy: { id: "asc" }, take: 64 });
        const markets = await store.reader.markets(rows.map(row => row.id));
        const ids = [...new Set(markets.flatMap(m => [m.baseAssetId, m.quoteAssetId]))];
        const assets = await store.reader.assets(ids);
        store.markets.reserve(markets.map(m => m.id)); store.assets.reserve(ids);
        for (const m of markets) store.markets.set(m.id, m);
        for (const a of assets) store.assets.set(a.id, a);
        sample("lazy-read-" + store.venue, { markets: store.markets.size, assets: store.assets.size });
      }
      const counts = await pool.query('SELECT (SELECT count(*) FROM "DiscoveredMarket")::int AS markets, (SELECT count(*) FROM "DiscoveredAsset")::int AS assets, (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database())::int AS connections');
      sample("validation-complete", { ...counts.rows[0], readOnly: true, rpcRequests: 0 });
      if (process.argv.includes("--dry-live")) {
        const { createDiscoveryEngine, fetchV4RangeLogs, fetchV2RangeLogs, ingestV4Range, ingestV2Range } = await import("@/lib/discovery/live");
        // Writer transport requires DISCOVERY_RPC_URL and refuses the public Robinhood RPC.
        const client = await openDiscoveryMemoryDryLiveClient();
        const dryEngines = Object.values(stores).map(store => createDiscoveryEngine(store, client));
        for (let iteration = 0; iteration < 2; iteration++) {
          const head = await client.getBlockNumber({ cacheTime: 0 });
          const to = head - 8n, from = to - 99n;
          for (const engine of dryEngines) {
            const store = engine.store as (typeof stores)["uniswap-v4"];
            const fetched = store.venue === "uniswap-v4" ? await fetchV4RangeLogs(client, from, to, false) : await fetchV2RangeLogs(client, store, from, to, false);
            await store.prepare(fetched.logs, fetched.pairLogs);
            const logs = store.venue === "uniswap-v4" ? await ingestV4Range(engine, client, from, to, { prefetched: fetched }) : await ingestV2Range(engine, client, from, to, { prefetched: fetched });
            sample("dry-live-" + store.venue, { iteration, from: String(from), to: String(to), logs, markets: store.markets.size, assets: store.assets.size, swaps: store.swaps.size, candles: store.candles.size });
            // Discard the simulation. No persistence/checkpoint/retention method is imported.
            store.clearDirty(); store.clearVolatile();
          }
        }
      }
    }
    console.log(JSON.stringify({ result: "PASS", durationMs: Math.round(performance.now() - started), stages }));
  } finally { await db.$disconnect(); await pool.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { crashDiscoveryMemoryPreflight(error); process.exitCode = 1; });
}
