/**
 * Read-only Robinhood 4663 market discovery indexer.
 * Never sends transactions. Separate from the 46630 PairFi protocol indexer.
 */
import "dotenv/config";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { CATCH_UP_BEHIND_BLOCKS, LiveAdaptiveRange } from "@/lib/discovery/adaptive-logs";
import { isTransientDbError } from "@/lib/discovery/db-retry";
import { MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { catchUpHealth } from "@/lib/discovery/health";
import {
  createDiscoveryClient,
  createDiscoveryEngine,
  ingestV2Range,
  ingestV4Range,
  isLiveCatchUp,
  liveCatchUpBatch,
  liveIndexerHealth,
  nextCheckpoint,
  resolveStartBlock,
  seedVenues,
  type IngestTimings,
} from "@/lib/discovery/live";
import { hydrateStore, loadCheckpoint, persistCheckpoint, persistEngine } from "@/lib/discovery/persist";
import { formatRpcError, isRateLimited, isRetryableRpcError, rateLimitResetMs, rpcRuntimeStats, resetRpcRuntimeStats, shouldSplitGetLogs, withRpcRetry } from "@/lib/discovery/rpc";
import { discoveryChainId, discoveryEndBlock, discoveryPollMs } from "@/lib/discovery/venues";
import { checkpointId } from "@/lib/discovery/identity";

async function main() {
  const chainId = discoveryChainId();
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Discovery indexer only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
  }
  const client = createDiscoveryClient();
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`ROBINHOOD_MAINNET_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const store = new MemoryDiscoveryStore();
  await hydrateStore(store, chainId, { swaps: false });
  seedVenues(store);
  const engine = createDiscoveryEngine(store, client);
  const poll = discoveryPollMs();
  resetRpcRuntimeStats();

  console.log(`[discovery] read-only chain ${chainId} live-tail`);
  const railway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
  const once = !railway && (process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true");
  const progressAt: Record<"uniswap-v4" | "uniswap-v2", number> = {
    "uniswap-v4": Date.now(),
    "uniswap-v2": Date.now(),
  };
  const windows: Record<"uniswap-v4" | "uniswap-v2", LiveAdaptiveRange> = {
    "uniswap-v4": new LiveAdaptiveRange(),
    "uniswap-v2": new LiveAdaptiveRange(),
  };
  const startedAt = Date.now();
  const origin: { head: bigint | null; last: Record<"uniswap-v4" | "uniswap-v2", bigint | null> } = {
    head: null,
    last: { "uniswap-v4": null, "uniswap-v2": null },
  };
  let consecutiveFailures = 0;
  let splitStreak = 0;

  for (;;) {
    let behindHead = 0n;
    try {
      const head = await withRpcRetry(() => client.getBlockNumber());
      const cap = discoveryEndBlock();
      const latest = cap != null && cap < head ? cap : head;
      if (origin.head == null) origin.head = latest;
      let pending = false;
      for (const venueId of ["uniswap-v4", "uniswap-v2"] as const) {
        const cp = store.getCheckpoint(checkpointId(chainId, venueId)) ?? (await loadCheckpoint(chainId, venueId));
        if (once && cp && cp.lastBlock >= latest) continue;
        const from = await resolveStartBlock(client, cp);
        if (from > latest) continue;
        pending = true;
        const behind = latest > from ? latest - from : 0n;
        if (behind > behindHead) behindHead = behind;
        if (origin.last[venueId] == null) origin.last[venueId] = from > 0n ? from - 1n : 0n;
        const health = liveIndexerHealth({
          head: latest,
          lastBlock: cp?.lastBlock ?? 0n,
          updatedAtMs: progressAt[venueId],
          nowMs: Date.now(),
        });
        if (health.stalled) {
          console.warn(
            `[discovery] stalled venue=${venueId} head=${latest} checkpoint=${cp?.lastBlock ?? "none"} behind=${health.behind} ageMs=${health.ageMs} — process running is not indexer healthy`,
          );
        }
        const catchUp = isLiveCatchUp(behind);
        const batch = liveCatchUpBatch(behind, splitStreak, windows[venueId].preferred);
        const to = from + batch - 1n > latest ? latest : from + batch - 1n;
        const timings: IngestTimings = { getLogsMs: 0, timestampsMs: 0, txFromMs: 0, ingestMs: 0 };
        const started = Date.now();
        const logs =
          venueId === "uniswap-v4"
            ? await ingestV4Range(engine, client, from, to, { catchUp, timings })
            : await ingestV2Range(engine, client, from, to, { catchUp, timings });
        windows[venueId].observe(logs, to - from + 1n);
        const next = nextCheckpoint({ chainId, venueId, startBlock: cp?.startBlock ?? from, toBlock: to });
        const persistStarted = Date.now();
        try {
          await persistEngine(engine, { skipCandles: catchUp, skipSnapshots: catchUp });
          store.upsertCheckpoint(next);
          await persistCheckpoint(next);
        } catch (err) {
          if (cp) store.upsertCheckpoint(cp);
          throw err;
        }
        const persistMs = Date.now() - persistStarted;
        store.clearVolatile();
        progressAt[venueId] = Date.now();
        consecutiveFailures = 0;
        splitStreak = 0;
        const durationMs = Date.now() - started;
        const originLast = origin.last[venueId] ?? from;
        const workerBlocks = to > originLast ? to - originLast : 0n;
        const chainBlocks = origin.head != null && latest > origin.head ? latest - origin.head : 0n;
        const rates = catchUpHealth({
          workerBlocks,
          chainBlocks,
          elapsedMs: Date.now() - startedAt,
        });
        if (logs || once || behind > CATCH_UP_BEHIND_BLOCKS || health.stalled) {
          console.log(
            `[discovery] ${venueId} ${from}-${to}/${latest}: ${logs} logs behind=${behind} batch=${batch} window=${windows[venueId].preferred} catchUp=${catchUp} durationMs=${durationMs} getLogsMs=${timings.getLogsMs} tsMs=${timings.timestampsMs} persistMs=${persistMs} txFromMs=${timings.txFromMs} ingestMs=${timings.ingestMs} workerPerH=${Math.round(rates.workerBlocksPerHour)} chainPerH=${Math.round(rates.chainBlocksPerHour)} shrinking=${rates.backlogShrinking} ageMs=${health.ageMs} markets=${engine.stats.marketsCreated} swaps=${engine.stats.swapsInserted} skipped=${engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
          );
        }
      }
      if (once && !pending) {
        console.log(
          `[discovery] catch-up complete markets=${store.listMarkets().length} swaps=${engine.stats.swapsInserted} skipped=${engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
        );
        return;
      }
    } catch (err) {
      consecutiveFailures += 1;
      const retryable = isRetryableRpcError(err) || isTransientDbError(err);
      if (shouldSplitGetLogs(err, 800n)) splitStreak += 1;
      console.error(`[discovery] ${formatRpcError(err)} failures=${consecutiveFailures} retryable=${retryable} splitStreak=${splitStreak}`);
      if (once && !retryable) throw err;
      const reset = isRateLimited(err) ? rateLimitResetMs(err) ?? 15_000 : 0;
      await sleep(Math.max(reset, Math.min(poll * 2 ** Math.min(consecutiveFailures, 8), 60_000)));
      continue;
    }
    if (once) continue;
    if (behindHead > 2_000n) continue;
    await sleep(poll);
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
