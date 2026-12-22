/**
 * One-off launch reconcile: persist recent swaps/candles only.
 * Does not move live or history DiscoveryIndexerState cursors.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { getLogsSafe, LIVE_MAX_RANGE } from "@/lib/discovery/adaptive-logs";
import { MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { V2_SWAP_EVENT } from "@/lib/discovery/events";
import {
  assertDiscoveryWriterRpcChain,
  createDiscoveryClient,
  createDiscoveryEngine,
  fetchV2RangeLogs,
  fetchV4RangeLogs,
  ingestV2Range,
  ingestV4Range,
  seedVenues,
  type PrefetchedRange,
} from "@/lib/discovery/live";
import { isStorageFullError, isTransientDbError } from "@/lib/discovery/db-retry";
import { discoveryDatabaseUrl } from "@/lib/discovery/db";
import { hydrateStore, persistEngine } from "@/lib/discovery/persist";
import { bootDiscoveryWriter } from "@/lib/discovery/writer-startup";
import type { SessionLockHandle } from "@/lib/discovery/writer-lock";
import { formatRpcError, isRetryableRpcError, withRpcRetry } from "@/lib/discovery/rpc";
import { discoveryChainId } from "@/lib/discovery/venues";

const KEEP_CANDLES = new Set(["5m", "15m", "1h", "1d"]);
const SIZE_BUDGET_BYTES = 400 * 1024 * 1024;
const HOURS = Number(process.env.RECONCILE_HOURS ?? "24");
const BLOCKS_PER_HOUR = 36_000n;
const WINDOW_RETRIES = 8;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function dbBytes(pool: Pool): Promise<number> {
  const r = await pool.query(`select pg_database_size(current_database())::bigint as bytes`);
  return Number(r.rows[0].bytes);
}

async function fetchV2ReconcileLogs(
  client: ReturnType<typeof createDiscoveryClient>,
  store: MemoryDiscoveryStore,
  from: bigint,
  to: bigint,
): Promise<PrefetchedRange> {
  const pairCreated = await fetchV2RangeLogs(client, store, from, to, true);
  const t = Date.now();
  const pairLogs = await getLogsSafe(client, {
    events: [V2_SWAP_EVENT],
    fromBlock: from,
    toBlock: to,
  });
  return {
    ...pairCreated,
    pairLogs,
    getLogsMs: pairCreated.getLogsMs + (Date.now() - t),
  };
}

async function main() {
  await bootDiscoveryWriter((lock) => runReconcile(lock));
}

export async function runReconcile(
  lock: SessionLockHandle,
  hooks: { createClient?: () => ReturnType<typeof createDiscoveryClient> } = {},
) {
  const chainId = discoveryChainId();
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`reconcile only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}`);
  }
  const client = (hooks.createClient ?? createDiscoveryClient)();
  await assertDiscoveryWriterRpcChain(client);
  const head = await withRpcRetry(() => client.getBlockNumber());
  const span = BLOCKS_PER_HOUR * BigInt(Math.max(1, Math.floor(HOURS)));
  const start = head > span ? head - span + 1n : 1n;
  const pool = new Pool({ connectionString: discoveryDatabaseUrl(), max: 1 });
  const store = new MemoryDiscoveryStore();
  console.log(`[reconcile] hydrate start head=${head} range=${start}-${head}`);
  const hydrateStarted = Date.now();
  await hydrateStore(store, chainId, { swaps: false });
  seedVenues(store);
  store.clearDirty();
  console.log(
    `[reconcile] hydrate done markets=${store.listMarkets().length} assets=${store.listAssets().length} durationMs=${Date.now() - hydrateStarted} dbBytes=${await dbBytes(pool)}`,
  );
  const engine = createDiscoveryEngine(store, client);
  let cursor = head;
  let windows = 0;
  let swaps = 0;
  let candles = 0;
  while (cursor >= start) {
    const used = await dbBytes(pool);
    if (used >= SIZE_BUDGET_BYTES) {
      console.log(`[reconcile] stop at size budget dbBytes=${used} last=${cursor}`);
      break;
    }
    const from = cursor - LIVE_MAX_RANGE + 1n < start ? start : cursor - LIVE_MAX_RANGE + 1n;
    let attempt = 0;
    for (;;) {
      try {
        store.clearVolatile();
        store.clearDirty();
        const [v4Prefetch, v2Prefetch] = await Promise.all([
          fetchV4RangeLogs(client, from, cursor, true),
          fetchV2ReconcileLogs(client, store, from, cursor),
        ]);
        await ingestV4Range(engine, client, from, cursor, { catchUp: true, prefetched: v4Prefetch });
        await ingestV2Range(engine, client, from, cursor, { catchUp: true, prefetched: v2Prefetch });
        store.dirtyCheckpoints.clear();
        for (const [key, candle] of store.candles) {
          if (!KEEP_CANDLES.has(candle.interval)) store.candles.delete(key);
        }
        const beforeSwaps = store.swaps.size;
        const beforeCandles = store.candles.size;
        await lock.assertHeld();
        await persistEngine(engine, { skipSnapshots: true, mergeCandles: true });
        store.clearDirty();
        store.clearVolatile();
        windows += 1;
        swaps += beforeSwaps;
        candles += beforeCandles;
        console.log(
          `[reconcile] ${from}-${cursor}/${head} swaps+${beforeSwaps} candles+${beforeCandles} dbBytes=${await dbBytes(pool)} windows=${windows}`,
        );
        break;
      } catch (err) {
        attempt += 1;
        const retryable = isRetryableRpcError(err) || isTransientDbError(err);
        console.error(
          `[reconcile] window ${from}-${cursor} ${formatRpcError(err)} attempt=${attempt} retryable=${retryable}`,
        );
        store.clearVolatile();
        store.clearDirty();
        if (isStorageFullError(err) || !retryable || attempt >= WINDOW_RETRIES) throw err;
        await sleep(Math.min(60_000, 2_000 * 2 ** Math.min(attempt, 5)));
      }
    }
    if (from === start) break;
    cursor = from - 1n;
  }
  const final = await dbBytes(pool);
  console.log(
    JSON.stringify({
      source: "reconcile-recent-discovery",
      head: head.toString(),
      start: start.toString(),
      last: cursor.toString(),
      windows,
      swapsInserted: swaps,
      candlesInserted: candles,
      dbBytes: final,
    }),
  );
  await pool.end();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(formatRpcError(err));
    process.exit(1);
  });
}
