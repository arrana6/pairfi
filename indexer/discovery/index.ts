/**
 * Read-only Robinhood 4663 market discovery indexer.
 * Never sends transactions. Separate from the 46630 PairFi protocol indexer.
 */
import "dotenv/config";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { CATCH_UP_BEHIND_BLOCKS, LiveAdaptiveRange } from "@/lib/discovery/adaptive-logs";
import { isStorageFullError, isTransientDbError } from "@/lib/discovery/db-retry";
import type { DiscoveryEngine } from "@/lib/discovery/engine";
import { catchUpHealth, hoursToCatchHead } from "@/lib/discovery/health";
import {
  canIngestPrefetchedNext,
  createDiscoveryClient,
  createDiscoveryEngine,
  fetchV2RangeLogs,
  fetchV4RangeLogs,
  ingestV2Range,
  ingestV4Range,
  isLiveCatchUp,
  liveCatchUpBatch,
  liveIndexerHealth,
  nextCheckpoint,
  resolveStartBlock,
  type IngestTimings,
  type PrefetchedRange,
} from "@/lib/discovery/live";
import { discoveryDatabaseUrl, prisma } from "@/lib/discovery/db";
import { loadCheckpoint, persistEngineThenCheckpoint } from "@/lib/discovery/persist";
import { formatRpcError, isRateLimited, isRetryableRpcError, onceModeShouldStop, rateLimitResetMs, rpcRuntimeStats, resetRpcRuntimeStats, shouldSplitGetLogs, withRpcRetry } from "@/lib/discovery/rpc";
import { discoveryStoragePolicy } from "@/lib/discovery/storage-policy";
import { discoveryChainId, discoveryEndBlock, discoveryPollMs, discoveryConfirmations } from "@/lib/discovery/venues";
import { checkpointId } from "@/lib/discovery/identity";
import type { PublicClient } from "viem";

import { startLiveStores, type LiveCatalogStore } from "@/lib/discovery/live-catalog";
import { liveCatalogReader } from "@/lib/discovery/live-catalog-db";
import { CacheCapacityError } from "@/lib/discovery/lru";

type LiveVenueId = "uniswap-v4" | "uniswap-v2";

/** Attach a handler immediately so a 429 during persist/sleep cannot crash Node. */
function watchPrefetch(p: Promise<PrefetchedRange>): Promise<PrefetchedRange> {
  void p.catch(() => undefined);
  return p;
}

async function main() {
  const chainId = discoveryChainId();
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Discovery indexer only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
  }
  // Identity fence before any RPC or store open: pairfi_discovery only; VERCEL=1 refused.
  discoveryDatabaseUrl();
  const client = createDiscoveryClient();
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`ROBINHOOD_MAINNET_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const venues: LiveVenueId[] = ["uniswap-v4", "uniswap-v2"];
  const stores = await startLiveStores(chainId, liveCatalogReader(chainId));
  console.log(`[discovery] bounded live startup ${JSON.stringify(process.memoryUsage())}`);
  const engines: Record<LiveVenueId, DiscoveryEngine> = {
    "uniswap-v4": createDiscoveryEngine(stores["uniswap-v4"], client),
    "uniswap-v2": createDiscoveryEngine(stores["uniswap-v2"], client),
  };
  const poll = discoveryPollMs();
  resetRpcRuntimeStats();

  console.log(`[discovery] read-only chain ${chainId} live-tail parallel-venues`);
  const railway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
  const onceRequested = process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true";
  // Railway long-lived workers ignore DISCOVERY_ONCE. AWS ONE-SHOT uses DISCOVERY_ONCE only after
  // an operator sentence containing APPROVED ONE-SHOT plus a rotated RPC (OPS-GATED.md) — not here.
  const once = !railway && onceRequested;
  if (onceRequested && railway) {
    console.warn(
      "[discovery] DISCOVERY_ONCE ignored under Railway env; long-lived tail continues (OPS-GATED ONE-SHOT is AWS-writer only)",
    );
  }
  if (once) {
    console.log(
      "[discovery] DISCOVERY_ONCE catch-up mode: one pass then exit; incomplete catch-up windows withhold candles/metrics (no invented zeros)",
    );
  }
  const progressAt: Record<LiveVenueId, number> = {
    "uniswap-v4": Date.now(),
    "uniswap-v2": Date.now(),
  };
  const windows: Record<LiveVenueId, LiveAdaptiveRange> = {
    "uniswap-v4": new LiveAdaptiveRange(),
    "uniswap-v2": new LiveAdaptiveRange(),
  };
  const startedAt = Date.now();
  const origin: { head: bigint | null; last: Record<LiveVenueId, bigint | null> } = {
    head: null,
    last: { "uniswap-v4": null, "uniswap-v2": null },
  };

  await Promise.all(
    venues.map((venueId) =>
      runVenue({
        venueId,
        chainId,
        client,
        engine: engines[venueId],
        store: stores[venueId],
        window: windows[venueId],
        once,
        poll,
        origin,
        startedAt,
        progressAt,
      }),
    ),
  );
  // One catch-up pass is finished. Do not fall through into the poll tail.
  // Disconnect so an idle pool cannot keep the once-mode process alive.
  if (once) {
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  }
}

async function runVenue(input: {
  venueId: LiveVenueId;
  chainId: number;
  client: PublicClient;
  engine: DiscoveryEngine;
  store: LiveCatalogStore;
  window: LiveAdaptiveRange;
  once: boolean;
  poll: number;
  origin: { head: bigint | null; last: Record<LiveVenueId, bigint | null> };
  startedAt: number;
  progressAt: Record<LiveVenueId, number>;
}): Promise<void> {
  let memoryRangeCap: bigint | null = null;
  let attemptedSpan = 0n;
  let consecutiveFailures = 0;
  let splitStreak = 0;
  let prefetch: Promise<PrefetchedRange> | null = null;
  let prefetchFrom: bigint | null = null;
  let prefetchTo: bigint | null = null;

  for (;;) {
    let behindHead = 0n;
    try {
      const head = await withRpcRetry(() => input.client.getBlockNumber());
      const cap = discoveryEndBlock();
      const confirmed = head > discoveryConfirmations() ? head - discoveryConfirmations() : 0n;
      const latest = cap != null && cap < confirmed ? cap : confirmed;
      if (input.origin.head == null) input.origin.head = latest;
      const cp =
        input.store.getCheckpoint(checkpointId(input.chainId, input.venueId)) ??
        (await loadCheckpoint(input.chainId, input.venueId));
      if (input.once && cp && cp.lastBlock >= latest) return;
      const from = await resolveStartBlock(input.client, cp);
      if (from > latest) {
        if (input.once) return;
        await sleep(input.poll);
        continue;
      }
      const behind = latest > from ? latest - from : 0n;
      behindHead = behind;
      if (input.origin.last[input.venueId] == null) input.origin.last[input.venueId] = from > 0n ? from - 1n : 0n;
      const health = liveIndexerHealth({
        head: latest,
        lastBlock: cp?.lastBlock ?? 0n,
        updatedAtMs: input.progressAt[input.venueId],
        nowMs: Date.now(),
      });
      if (health.stalled) {
        console.warn(
          `[discovery] stalled venue=${input.venueId} head=${latest} checkpoint=${cp?.lastBlock ?? "none"} behind=${health.behind} ageMs=${health.ageMs} — process running is not indexer healthy`,
        );
      }
      const catchUp = isLiveCatchUp(behind);
      const preferredBatch = liveCatchUpBatch(behind, splitStreak, input.window.preferred);
      const batch = memoryRangeCap != null && memoryRangeCap < preferredBatch ? memoryRangeCap : preferredBatch;
      attemptedSpan = batch;
      const to = from + batch - 1n > latest ? latest : from + batch - 1n;
      const reuse =
        prefetch && prefetchFrom === from && prefetchTo === to
          ? prefetch
          : watchPrefetch(
              input.venueId === "uniswap-v4"
                ? fetchV4RangeLogs(input.client, from, to, catchUp)
                : fetchV2RangeLogs(input.client, input.store, from, to, catchUp),
            );
      prefetch = null;
      prefetchFrom = null;
      prefetchTo = null;
      const fetched = await reuse;
      await input.store.prepare(fetched.logs, fetched.pairLogs);
      const timings: IngestTimings = {
        getLogsMs: fetched.getLogsMs,
        timestampsMs: fetched.timestampsMs,
        txFromMs: 0,
        ingestMs: 0,
      };
      const started = Date.now();
      const unknownBefore = input.engine.stats.swapsUnknownPool + input.engine.stats.skippedMalformedLogs;
      const logs =
        input.venueId === "uniswap-v4"
          ? await ingestV4Range(input.engine, input.client, from, to, { catchUp, timings, prefetched: fetched })
          : await ingestV2Range(input.engine, input.client, from, to, { catchUp, timings, prefetched: fetched });
      input.window.observe(logs, to - from + 1n);
      const next = nextCheckpoint({
        chainId: input.chainId,
        venueId: input.venueId,
        startBlock: cp?.startBlock ?? from,
        toBlock: to,
      });
      const [fromHeader, toHeader] = await Promise.all([
        withRpcRetry(() => input.client.getBlock({ blockNumber: from })),
        withRpcRetry(() => input.client.getBlock({ blockNumber: to })),
      ]);
      const liveWindow = { from, fromTime: new Date(Number(fromHeader.timestamp) * 1000),
        toTime: new Date(Number(toHeader.timestamp) * 1000),
        complete: !catchUp && unknownBefore === input.engine.stats.swapsUnknownPool + input.engine.stats.skippedMalformedLogs };
      const persistStarted = Date.now();
      const persistP = persistEngineThenCheckpoint(input.engine, input.store, next, cp, {
        liveWindow,
        skipCandles: catchUp,
        skipSnapshots: catchUp,
        skipSwaps: catchUp,
      });
      const resumeFrom = next.safeBlock + 1n;
      if (resumeFrom <= latest && memoryRangeCap == null) {
        const nextBehind = latest > resumeFrom ? latest - resumeFrom : 0n;
        const nextCatchUp = isLiveCatchUp(nextBehind);
        const nextBatch = liveCatchUpBatch(nextBehind, splitStreak, input.window.preferred);
        const nextTo = resumeFrom + nextBatch - 1n > latest ? latest : resumeFrom + nextBatch - 1n;
        prefetchFrom = resumeFrom;
        prefetchTo = nextTo;
        prefetch =
          watchPrefetch(
            input.venueId === "uniswap-v4"
              ? fetchV4RangeLogs(input.client, resumeFrom, nextTo, nextCatchUp)
              : fetchV2RangeLogs(input.client, input.store, resumeFrom, nextTo, nextCatchUp),
          );
      }
      await persistP;
      if (!canIngestPrefetchedNext({ persisted: true, checkpointWritten: true })) {
        prefetch = null;
      }
      input.store.clearVolatile();
      if (memoryRangeCap != null && logs < 2_500) {
        const grown: bigint = memoryRangeCap + memoryRangeCap / 2n;
        memoryRangeCap = grown >= preferredBatch ? null : grown;
      }
      input.progressAt[input.venueId] = Date.now();
      consecutiveFailures = 0;
      splitStreak = 0;
      const persistMs = Date.now() - persistStarted;
      const durationMs = Date.now() - started;
      const originLast = input.origin.last[input.venueId] ?? from;
      const workerBlocks = to > originLast ? to - originLast : 0n;
      const chainBlocks = input.origin.head != null && latest > input.origin.head ? latest - input.origin.head : 0n;
      const rates = catchUpHealth({
        workerBlocks,
        chainBlocks,
        elapsedMs: Date.now() - input.startedAt,
      });
      const eta = hoursToCatchHead({
        backlog: behind,
        workerBlocksPerHour: rates.workerBlocksPerHour,
        chainBlocksPerHour: rates.chainBlocksPerHour,
      });
      if (logs || input.once || behind > CATCH_UP_BEHIND_BLOCKS || health.stalled) {
        console.log(
          `[discovery] ${input.venueId} ${from}-${to}/${latest}: ${logs} logs behind=${behind} batch=${batch} window=${input.window.preferred} catchUp=${catchUp} durationMs=${durationMs} getLogsMs=${timings.getLogsMs} tsMs=${timings.timestampsMs} persistMs=${persistMs} txFromMs=${timings.txFromMs} ingestMs=${timings.ingestMs} workerPerH=${Math.round(rates.workerBlocksPerHour)} chainPerH=${Math.round(rates.chainBlocksPerHour)} shrinking=${rates.backlogShrinking} etaH=${eta == null ? "n/a" : eta.toFixed(1)} ageMs=${health.ageMs} markets=${input.engine.stats.marketsCreated} swaps=${input.engine.stats.swapsInserted} skipped=${input.engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
        );
      }
    } catch (err) {
      prefetch = null;
      prefetchFrom = null;
      prefetchTo = null;
      if (err instanceof CacheCapacityError) {
        // Never advance the checkpoint or evict dirty rows when a dense range cannot fit.
        const minimum = discoveryConfirmations() + 1n;
        memoryRangeCap = attemptedSpan / 2n > minimum ? attemptedSpan / 2n : minimum;
      }
      consecutiveFailures += 1;
      const retryable = err instanceof CacheCapacityError || isRetryableRpcError(err) || isTransientDbError(err);
      if (shouldSplitGetLogs(err, 800n)) splitStreak += 1;
      console.error(`[discovery] ${input.venueId} ${formatRpcError(err)} failures=${consecutiveFailures} retryable=${retryable} splitStreak=${splitStreak}`);
      // Long-lived mode still retries. Once-mode exits non-zero: immediately on DNS/connect
      // failures (withRpcRetry already spent its budget), and after a few outer attempts otherwise.
      if (input.once && onceModeShouldStop(err, consecutiveFailures, retryable)) throw err;
      const reset = isRateLimited(err) ? rateLimitResetMs(err) ?? 15_000 : 0;
      await sleep(isStorageFullError(err) ? discoveryStoragePolicy().fullBackoffMs : Math.max(reset, Math.min(input.poll * 2 ** Math.min(consecutiveFailures, 8), 60_000)));
      continue;
    }
    if (input.once) continue;
    if (behindHead > 2_000n) continue;
    await sleep(input.poll);
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

process.on("unhandledRejection", (err) => {
  console.error(`[discovery] unhandledRejection ${formatRpcError(err)}`);
});

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
