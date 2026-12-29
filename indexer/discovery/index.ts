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
  fetchV3RangeLogs,
  fetchV4RangeLogs,
  ingestV2Range,
  ingestV3Range,
  ingestV4Range,
  isLiveCatchUp,
  liveCatchUpBatch,
  liveIndexerHealth,
  resolveStartBlock,
  type IngestTimings,
  type PrefetchedRange,
} from "@/lib/discovery/live";
import { CanonicalAdvanceRefused, assessIndexerWindow } from "@/lib/discovery/canonical-advance";
import { canonicalJournal } from "@/lib/discovery/canonical-journal";
import { loadCheckpoint, persistEngineThenCheckpoint } from "@/lib/discovery/persist";
import { formatRpcError, isRateLimited, isRetryableRpcError, rateLimitResetMs, rpcRuntimeStats, resetRpcRuntimeStats, shouldSplitGetLogs, withRpcRetry } from "@/lib/discovery/rpc";
import { WriterFenceStale } from "@/lib/discovery/writer-fence";
import { WriterLockLost } from "@/lib/discovery/writer-lock";
import { bootDiscoveryWriter, type DiscoveryWriterConnect } from "@/lib/discovery/writer-startup";
import {
  assertForwardIndexingRange,
  assertLiveProductionActivation,
  beginIndexingWindow,
  clampIndexingRange,
  resolveLiveWriterControls,
  WindowBudget,
  type LiveWriterControls,
} from "@/lib/discovery/writer-controls";
import { discoveryStoragePolicy } from "@/lib/discovery/storage-policy";
import { discoveryChainId, discoveryEndBlock, discoveryPollMs, discoveryConfirmations } from "@/lib/discovery/venues";
import { skipContractScanWhileDisabled } from "@/lib/discovery/contract-creation";
import { liveWindowIndexesEvents } from "@/lib/discovery/historical-events";
import { contractCatchUpFrom, storedContractReceiptBlock } from "@/lib/discovery/contract-runtime";
import { executeIndexerWindow, selectContractCommit } from "@/lib/discovery/indexer-window";
import { checkpointId } from "@/lib/discovery/identity";
import { discoveryProjector } from "@/lib/indexer/canonical";
import { pathToFileURL } from "node:url";
import type { PublicClient } from "viem";

import { startLiveStores, type LiveCatalogReader, type LiveCatalogStore } from "@/lib/discovery/live-catalog";
import { liveCatalogReader } from "@/lib/discovery/live-catalog-db";
import { CacheCapacityError } from "@/lib/discovery/lru";

type LiveVenueId = "uniswap-v4" | "uniswap-v2";

/** Attach a handler immediately so a 429 during persist/sleep cannot crash Node. */
function watchPrefetch(p: Promise<PrefetchedRange>): Promise<PrefetchedRange> {
  void p.catch(() => undefined);
  return p;
}

export type LiveIndexerIo = {
  startStores?: (chainId: number, reader: LiveCatalogReader) => Promise<Record<LiveVenueId, LiveCatalogStore>>;
  assess?: typeof assessIndexerWindow;
  fetchRange?: (
    venueId: LiveVenueId,
    client: PublicClient,
    store: LiveCatalogStore,
    from: bigint,
    to: bigint,
    catchUp: boolean,
  ) => Promise<PrefetchedRange>;
  ingestRange?: (
    venueId: LiveVenueId,
    engine: DiscoveryEngine,
    client: PublicClient,
    from: bigint,
    to: bigint,
    catchUp: boolean,
    timings: IngestTimings,
    prefetched: PrefetchedRange,
  ) => Promise<number>;
  persist?: typeof persistEngineThenCheckpoint;
  endBlock?: bigint | null;
  confirmations?: bigint;
  sleep?: (ms: number) => Promise<void>;
};

export type LiveVenueRun = {
  venueId: LiveVenueId;
  attempts: number;
  completed: number;
  stop: "max_windows_reached" | "end_block_reached" | "once_caught_up" | "at_confirmed_head";
};

export async function startDiscoveryIndexer(hooks: {
  createClient?: () => PublicClient;
  connect?: DiscoveryWriterConnect;
} = {}) {
  const controls = resolveLiveWriterControls(process.env);
  assertLiveProductionActivation();
  return bootDiscoveryWriter(async (lock) => {
    const client = (hooks.createClient ?? createDiscoveryClient)();
    return runLiveIndexer(
      client,
      () => lock.assertHeld(),
      controls,
      controls.endBlock == null ? {} : { endBlock: controls.endBlock },
    );
  }, {
    connect: hooks.connect,
  });
}

export async function runLiveIndexer(
  client: PublicClient,
  assertWriterLock: () => Promise<void>,
  controls: LiveWriterControls,
  io: LiveIndexerIo = {},
): Promise<LiveVenueRun[]> {
  const chainId = discoveryChainId();
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Discovery indexer only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
  }
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`DISCOVERY_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  if (controls.chainId !== chainId) {
    throw new Error(`Discovery writer controls requested chain ${controls.chainId}. Refusing chain ${chainId}.`);
  }
  const venues = controls.venues;
  const budget = controls.maxWindows == null ? null : new WindowBudget(controls.maxWindows);
  const stores = await (io.startStores ?? startLiveStores)(chainId, liveCatalogReader(chainId));
  console.log(`[discovery] bounded live startup ${JSON.stringify(process.memoryUsage())}`);
  const engines = {} as Record<LiveVenueId, DiscoveryEngine>;
  for (const venueId of venues) engines[venueId] = createDiscoveryEngine(stores[venueId], client);
  const poll = discoveryPollMs();
  resetRpcRuntimeStats();

  console.log(`[discovery] read-only chain ${chainId} venues=${venues.join(",")} windows=${controls.maxWindows ?? "uncapped"}`);
  const railway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
  const once = !railway && (process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true");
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

  return Promise.all(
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
        assertWriterLock,
        budget,
        endBlock: io.endBlock,
        confirmations: io.confirmations,
        io,
      }),
    ),
  );
}

async function main() {
  await startDiscoveryIndexer();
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
  assertWriterLock: () => Promise<void>;
  budget: WindowBudget | null;
  endBlock: bigint | null | undefined;
  confirmations: bigint | undefined;
  io: LiveIndexerIo;
}): Promise<LiveVenueRun> {
  let memoryRangeCap: bigint | null = null;
  let attemptedSpan = 0n;
  let consecutiveFailures = 0;
  let splitStreak = 0;
  let prefetch: Promise<PrefetchedRange> | null = null;
  let prefetchFrom: bigint | null = null;
  let prefetchTo: bigint | null = null;
  let attempts = 0;
  let reachedEnd = false;
  const finish = (stop: LiveVenueRun["stop"]): LiveVenueRun => ({
    venueId: input.venueId,
    attempts,
    completed: input.budget?.completed ?? 0,
    stop,
  });

  for (;;) {
    let behindHead = 0n;
    try {
      await input.assertWriterLock();
      const head = await withRpcRetry(() => input.client.getBlockNumber());
      const cap = input.endBlock !== undefined ? input.endBlock : discoveryEndBlock();
      const confirmations = input.confirmations ?? discoveryConfirmations();
      const confirmed = head > confirmations ? head - confirmations : 0n;
      const latest = cap != null && cap < confirmed ? cap : confirmed;
      if (input.origin.head == null) input.origin.head = latest;
      const cp =
        input.store.getCheckpoint(checkpointId(input.chainId, input.venueId)) ??
        (await loadCheckpoint(input.chainId, input.venueId));
      if (input.once && cp && cp.lastBlock >= latest) return finish("once_caught_up");
      const from = await resolveStartBlock(input.client, cp);
      const preview = clampIndexingRange({ from, confirmedHead: confirmed, endBlock: cap, span: 1n });
      if (preview.action === "exhausted") {
        const idle = beginIndexingWindow({
          from,
          latest: preview.latest,
          endBlock: cap,
          once: input.once,
          budget: input.budget,
        });
        if (idle.action === "stop") return finish(idle.reason);
        if (idle.action === "poll") {
          await (input.io.sleep ?? sleep)(input.poll);
          continue;
        }
        return finish(preview.reason === "end_block_reached" ? "end_block_reached" : "at_confirmed_head");
      }
      const decision = beginIndexingWindow({
        from,
        latest,
        endBlock: cap,
        once: input.once,
        budget: input.budget,
      });
      if (decision.action === "stop") return finish(decision.reason);
      if (decision.action === "poll") {
        await (input.io.sleep ?? sleep)(input.poll);
        continue;
      }
      // `latest` is the confirmed head clamped to DISCOVERY_END_BLOCK.
      // Catch-up is distance to that clamped head, not the real chain head.
      const behind = latest > from ? latest - from : 0n;
      const preferredBatch = liveCatchUpBatch(behind, splitStreak, input.window.preferred);
      const batch = memoryRangeCap != null && memoryRangeCap < preferredBatch ? memoryRangeCap : preferredBatch;
      const bounded = clampIndexingRange({ from, confirmedHead: confirmed, endBlock: cap, span: batch });
      if (bounded.action !== "index") {
        return finish(bounded.reason === "end_block_reached" ? "end_block_reached" : "at_confirmed_head");
      }
      assertForwardIndexingRange(bounded.from, bounded.to, cap);
      const to = bounded.to;
      attempts += 1;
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
      // A 64-block cap is within 10_000 blocks, so this window also reads Swap and Sync.
      const catchUp = isLiveCatchUp(behind);
      attemptedSpan = batch;
      const assess = input.io.assess ?? assessIndexerWindow;
      const canonical = await assess({
        chainId: input.chainId,
        venueId: input.venueId,
        from,
        to,
        checkpointBlock: cp?.lastBlock ?? null,
        durable: true,
        store: input.store,
        readHeader: async (number) => {
          const block = await withRpcRetry(() => input.client.getBlock({ blockNumber: number }));
          return { number: block.number, hash: block.hash, parentHash: block.parentHash, timestamp: block.timestamp };
        },
      });
      if (canonical.rewound) {
        prefetch = null;
        prefetchFrom = null;
        prefetchTo = null;
        continue;
      }
      skipContractScanWhileDisabled();
      const fetchRange = input.io.fetchRange ?? ((venueId, rpc, store, rangeFrom, rangeTo, rangeCatchUp) =>
        venueId === "uniswap-v4"
          ? fetchV4RangeLogs(rpc, rangeFrom, rangeTo, rangeCatchUp)
          : (venueId as string) === "uniswap-v3"
            ? fetchV3RangeLogs(rpc, store, rangeFrom, rangeTo, rangeCatchUp)
            : fetchV2RangeLogs(rpc, store, rangeFrom, rangeTo, rangeCatchUp));
      const reuse =
        prefetch && prefetchFrom === from && prefetchTo === to
          ? prefetch
          : watchPrefetch(fetchRange(input.venueId, input.client, input.store, from, to, catchUp));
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
      const ingestRange = input.io.ingestRange ?? ((venueId, engine, rpc, rangeFrom, rangeTo, rangeCatchUp, rangeTimings, prefetched) =>
        venueId === "uniswap-v4"
          ? ingestV4Range(engine, rpc, rangeFrom, rangeTo, { catchUp: rangeCatchUp, timings: rangeTimings, prefetched })
          : (venueId as string) === "uniswap-v3"
            ? ingestV3Range(engine, rpc, rangeFrom, rangeTo, { catchUp: rangeCatchUp, timings: rangeTimings, prefetched })
            : ingestV2Range(engine, rpc, rangeFrom, rangeTo, { catchUp: rangeCatchUp, timings: rangeTimings, prefetched }));
      const logs = await ingestRange(input.venueId, input.engine, input.client, from, to, catchUp, timings, fetched);
      input.window.observe(logs, to - from + 1n);
      const lastReceiptBlock = await storedContractReceiptBlock();
      const contractResumeFrom = contractCatchUpFrom({ lastReceiptBlock, venueFrom: from });
      const executed = await executeIndexerWindow({
        chainId: input.chainId,
        venueId: input.venueId,
        from,
        to,
        startBlock: cp?.startBlock ?? from,
        headers: canonical.record,
        logCount: logs,
        contractResumeFrom,
      });
      const next = executed.checkpoint;
      const contractWrite = selectContractCommit({
        venueId: input.venueId,
        owner: "uniswap-v2",
        scan: executed.scan,
      });
      const [fromHeader, toHeader] = await Promise.all([
        headerFromCanonicalOrRpc(canonical.record, from, input.client),
        headerFromCanonicalOrRpc(canonical.record, to, input.client),
      ]);
      const eventsIndexed = liveWindowIndexesEvents(catchUp);
      const liveWindow = { from, fromTime: fromHeader.timestamp,
        toTime: toHeader.timestamp,
        complete: eventsIndexed && unknownBefore === input.engine.stats.swapsUnknownPool + input.engine.stats.skippedMalformedLogs };
      const persistStarted = Date.now();
      const persist = input.io.persist ?? persistEngineThenCheckpoint;
      const persistP = persist(input.engine, input.store, next, cp, {
        liveWindow,
        skipCandles: catchUp,
        skipSnapshots: catchUp,
        skipSwaps: catchUp,
        canonicalBlocks: canonical.record,
        ...(contractWrite ?? {}),
      });
      const resumeFrom = next.safeBlock + 1n;
      if (!input.budget?.isExhausted() && resumeFrom <= latest && memoryRangeCap == null) {
        const nextBehind = latest > resumeFrom ? latest - resumeFrom : 0n;
        const nextCatchUp = isLiveCatchUp(nextBehind);
        const nextBatch = liveCatchUpBatch(nextBehind, splitStreak, input.window.preferred);
        const nextRange = clampIndexingRange({
          from: resumeFrom,
          confirmedHead: confirmed,
          endBlock: cap,
          span: nextBatch,
        });
        if (nextRange.action === "index") {
          assertForwardIndexingRange(nextRange.from, nextRange.to, cap);
          prefetchFrom = nextRange.from;
          prefetchTo = nextRange.to;
          prefetch = watchPrefetch(
            fetchRange(input.venueId, input.client, input.store, nextRange.from, nextRange.to, nextCatchUp),
          );
        }
      }
      await persistP;
      input.budget?.markCompleted();
      if (cap != null && to >= cap) reachedEnd = true;
      canonicalJournal.record(discoveryProjector(input.chainId, input.venueId), canonical.record);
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
          `[discovery] ${input.venueId} ${from}-${to}/${latest}: ${logs} logs behind=${behind} batch=${batch} window=${input.window.preferred} catchUp=${catchUp} canonical=${canonical.parentLinked ? "full" : "tail"} durationMs=${durationMs} getLogsMs=${timings.getLogsMs} tsMs=${timings.timestampsMs} persistMs=${persistMs} txFromMs=${timings.txFromMs} ingestMs=${timings.ingestMs} workerPerH=${Math.round(rates.workerBlocksPerHour)} chainPerH=${Math.round(rates.chainBlocksPerHour)} shrinking=${rates.backlogShrinking} etaH=${eta == null ? "n/a" : eta.toFixed(1)} ageMs=${health.ageMs} markets=${input.engine.stats.marketsCreated} swaps=${input.engine.stats.swapsInserted} skipped=${input.engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
        );
      }
    } catch (err) {
      if (err instanceof WriterLockLost || err instanceof WriterFenceStale || err instanceof CanonicalAdvanceRefused) throw err;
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
      if (input.once && !retryable) throw err;
      if (input.budget?.isExhausted()) throw err;
      const reset = isRateLimited(err) ? rateLimitResetMs(err) ?? 15_000 : 0;
      await (input.io.sleep ?? sleep)(isStorageFullError(err) ? discoveryStoragePolicy().fullBackoffMs : Math.max(reset, Math.min(input.poll * 2 ** Math.min(consecutiveFailures, 8), 60_000)));
      continue;
    }
    if (reachedEnd) return finish("end_block_reached");
    if (input.budget?.isExhausted()) return finish("max_windows_reached");
    if (input.once) continue;
    if (behindHead > 2_000n) continue;
    await (input.io.sleep ?? sleep)(input.poll);
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function headerFromCanonicalOrRpc(
  record: Array<{ number: bigint; timestamp: Date | null }>,
  blockNumber: bigint,
  client: PublicClient,
): Promise<{ timestamp: Date }> {
  const cached = record.find((header) => header.number === blockNumber);
  if (cached?.timestamp) return { timestamp: cached.timestamp };
  const block = await withRpcRetry(() => client.getBlock({ blockNumber }));
  return { timestamp: new Date(Number(block.timestamp) * 1000) };
}

process.on("unhandledRejection", (err) => {
  console.error(`[discovery] unhandledRejection ${formatRpcError(err)}`);
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(formatRpcError(err));
    process.exit(1);
  });
}
