/**
 * Sharded historical catalog scan. Initialize / PairCreated only.
 * Independent checkpoints: uniswap-v4-history-sN / uniswap-v2-history-sN.
 * Does not touch live venue cursors or the sequential *-history prefix.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { discoveryStoragePolicy } from "@/lib/discovery/storage-policy";
import { writeFileSync } from "node:fs";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { AdaptiveRange, historyInitialRange } from "@/lib/discovery/adaptive-logs";
import { ingestHistoryCatalogRange, type HistoryVenueId } from "@/lib/discovery/backfill";
import { isStorageFullError, isTransientDbError } from "@/lib/discovery/db-retry";
import { MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { createDiscoveryClient, createDiscoveryEngine, seedVenues } from "@/lib/discovery/live";
import { loadCheckpoint, persistEngineThenCheckpoint } from "@/lib/discovery/persist";
import { WriterFenceStale } from "@/lib/discovery/writer-fence";
import { WriterLockLost } from "@/lib/discovery/writer-lock";
import { bootDiscoveryWriter, type DiscoveryWriterConnect } from "@/lib/discovery/writer-startup";
import { formatRpcError, isRetryableRpcError, rpcRuntimeStats, resetRpcRuntimeStats, withRpcRetry } from "@/lib/discovery/rpc";
import {
  shardCheckpoint,
  shardCheckpointVenueId,
  shardComplete,
  shardResumeFrom,
  type CatalogShard,
} from "@/lib/discovery/shards";
import { discoveryChainId, discoveryPollMs, robinhoodBackfillRpcUrl } from "@/lib/discovery/venues";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

function parseVenue(raw: string): HistoryVenueId {
  if (raw === "uniswap-v4" || raw === "uniswap-v2") return raw;
  throw new Error(`DISCOVERY_SHARD_VENUE must be uniswap-v4 or uniswap-v2, got ${raw}`);
}

function shardFromEnv(): CatalogShard {
  const venueId = parseVenue(requiredEnv("DISCOVERY_SHARD_VENUE"));
  const shardId = Number(requiredEnv("DISCOVERY_SHARD_ID"));
  if (!Number.isInteger(shardId) || shardId < 0) throw new Error("DISCOVERY_SHARD_ID must be a non-negative integer");
  const start = BigInt(requiredEnv("DISCOVERY_SHARD_START"));
  const end = BigInt(requiredEnv("DISCOVERY_SHARD_END"));
  if (end < start) throw new Error("DISCOVERY_SHARD_END must be >= DISCOVERY_SHARD_START");
  return {
    venueId,
    shardId,
    start,
    end,
    checkpointVenueId: shardCheckpointVenueId(venueId, shardId),
  };
}

function statusPath(shard: CatalogShard) {
  return process.env.DISCOVERY_SHARD_STATUS_PATH?.trim() || `/tmp/pairfi-catalog-${shard.venueId}-s${shard.shardId}.status.json`;
}

function writeStatus(shard: CatalogShard, extra: Record<string, unknown>) {
  const body = {
    pid: process.pid,
    venue: shard.venueId,
    shardId: shard.shardId,
    start: shard.start.toString(),
    end: shard.end.toString(),
    checkpointVenueId: shard.checkpointVenueId,
    updatedAt: new Date().toISOString(),
    ...extra,
  };
  writeFileSync(statusPath(shard), `${JSON.stringify(body, null, 2)}\n`);
}

export async function startDiscoveryShard(hooks: {
  createClient?: (rpcUrl?: string) => ReturnType<typeof createDiscoveryClient>;
  connect?: DiscoveryWriterConnect;
} = {}) {
  return bootDiscoveryWriter(async (lock) => {
    const chainId = discoveryChainId();
    if (chainId !== ROBINHOOD_CHAIN_ID) {
      throw new Error(`Discovery shard only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
    }
    const shard = shardFromEnv();
    let lastCheckpoint: string | null = null;
    writeStatus(shard, { checkpoint: lastCheckpoint, status: "starting", pid: process.pid });
    const backfillRpc = robinhoodBackfillRpcUrl();
    const client = (hooks.createClient ?? createDiscoveryClient)(backfillRpc ?? undefined);
    return runShard(chainId, shard, client, () => lock.assertHeld(), lastCheckpoint);
  }, { connect: hooks.connect });
}

async function runShard(
  chainId: number,
  shard: CatalogShard,
  client: ReturnType<typeof createDiscoveryClient>,
  assertWriterLock: () => Promise<void>,
  lastCheckpoint: string | null,
) {
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`RPC returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const store = new MemoryDiscoveryStore();
  seedVenues(store);
  const engine = createDiscoveryEngine(store, client);
  const poll = discoveryPollMs();
  resetRpcRuntimeStats();
  const range = new AdaptiveRange(historyInitialRange());
  let consecutiveFailures = 0;

  const backfillRpc = robinhoodBackfillRpcUrl();
  const started = JSON.stringify({
    source: "discovery-shard",
    pid: process.pid,
    venue: shard.venueId,
    shardId: shard.shardId,
    start: shard.start.toString(),
    end: shard.end.toString(),
    checkpointVenueId: shard.checkpointVenueId,
    backfillRpc: Boolean(backfillRpc),
    catalogOnly: true,
  });
  console.error(started);
  writeStatus(shard, { checkpoint: lastCheckpoint, status: "starting" });

  for (;;) {
    try {
      await assertWriterLock();
      const cp = await loadCheckpoint(chainId, shard.checkpointVenueId);
      if (shardComplete(shard, cp)) {
        writeStatus(shard, { checkpoint: cp?.lastBlock.toString() ?? shard.end.toString(), status: "complete" });
        console.error(
          `[shard] complete venue=${shard.venueId} shard=${shard.shardId} last=${cp?.lastBlock.toString() ?? shard.end.toString()} pid=${process.pid}`,
        );
        return;
      }
      const from = shardResumeFrom(shard, cp);
      if (from > shard.end) {
        writeStatus(shard, { checkpoint: shard.end.toString(), status: "complete" });
        return;
      }
      const window = range.next(from, shard.end + 1n);
      if (!window) {
        writeStatus(shard, { checkpoint: cp?.lastBlock.toString() ?? null, status: "complete" });
        return;
      }
      const logs = await ingestHistoryCatalogRange(engine, client, shard.venueId, window.from, window.to);
      range.observe(logs, window.to - window.from + 1n);
      const next = shardCheckpoint({ chainId, shard, toBlock: window.to });
      await persistEngineThenCheckpoint(engine, store, next, cp, { catalog: true });
      store.clearVolatile();
      consecutiveFailures = 0;
      lastCheckpoint = next.lastBlock.toString();
      writeStatus(shard, {
        checkpoint: lastCheckpoint,
        status: "running",
        logs,
        window: range.preferred.toString(),
        rpcRetries: rpcRuntimeStats.retries,
      });
      console.error(
        `[shard] ${shard.venueId} s${shard.shardId} ${window.from}-${window.to}/${shard.end}: ${logs} logs markets=${engine.stats.marketsCreated} assets=${engine.stats.assetsCreated} skipped=${engine.stats.skippedMalformedLogs} window=${range.preferred} checkpoint=${next.lastBlock} pid=${process.pid} rpcRetries=${rpcRuntimeStats.retries}`,
      );
    } catch (err) {
      if (err instanceof WriterLockLost || err instanceof WriterFenceStale) throw err;
      consecutiveFailures += 1;
      const retryable = isRetryableRpcError(err) || isTransientDbError(err);
      writeStatus(shard, {
        checkpoint: lastCheckpoint,
        status: "retrying",
        error: formatRpcError(err),
        retryable,
        failures: consecutiveFailures,
      });
      console.error(`[shard] ${formatRpcError(err)} failures=${consecutiveFailures} retryable=${retryable} pid=${process.pid}`);
      await sleep(isStorageFullError(err) ? discoveryStoragePolicy().fullBackoffMs : Math.min(poll * 2 ** Math.min(consecutiveFailures, 8), 60_000));
      continue;
    }
  }
}

async function main() {
  await startDiscoveryShard();
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
