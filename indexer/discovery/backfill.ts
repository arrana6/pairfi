/**
 * Historical 4663 catalog backfill. Separate from the live `pnpm discovery:indexer` worker.
 * Writes the same discovery tables. Checkpoints use *-history venue ids so live progress is untouched.
 *
 * Phase A: Initialize / PairCreated only, adaptive eth_getLogs windows, frozen target cap.
 * Phase C: current price/liquidity enrichment (no genesis swap scan).
 * Phase D: recent swap window for charts — not full historical swaps.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { discoveryStoragePolicy } from "@/lib/discovery/storage-policy";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { AdaptiveRange, catalogScanImpractical, historyInitialRange } from "@/lib/discovery/adaptive-logs";
import {
  CATALOG_TARGET_VENUE,
  catalogPlan,
  catalogTargetCheckpoint,
  historyCheckpoint,
  historyScanComplete,
  ingestHistoryCatalogRange,
  nextHistoryRange,
  readV2FactoryPairCount,
  resolveFrozenCatalogCap,
  type HistoryVenueId,
} from "@/lib/discovery/backfill";
import { isStorageFullError, isTransientDbError } from "@/lib/discovery/db-retry";
import { MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { enrichMarketCatalog } from "@/lib/discovery/enrich";
import {
  createDiscoveryClient,
  createDiscoveryEngine,
  seedVenues,
} from "@/lib/discovery/live";
import { hydrateStore, loadCheckpoint, persistCheckpoint, persistEngine } from "@/lib/discovery/persist";
import { WriterFenceStale } from "@/lib/discovery/writer-fence";
import { WriterLockLost } from "@/lib/discovery/writer-lock";
import { bootDiscoveryWriter, type DiscoveryWriterConnect } from "@/lib/discovery/writer-startup";
import { ingestRecentV2Swaps, ingestRecentV4Swaps, recentFromBlock, recentWindowBlocks } from "@/lib/discovery/recent";
import { formatRpcError, isRetryableRpcError, rpcRuntimeStats, resetRpcRuntimeStats, withRpcRetry } from "@/lib/discovery/rpc";
import { provenVenueStartBlock, V2_FACTORY_START, V4_POOL_MANAGER_START } from "@/lib/discovery/start-blocks";
import { discoveryChainId, discoveryPollMs } from "@/lib/discovery/venues";

const VENUES: HistoryVenueId[] = ["uniswap-v4", "uniswap-v2"];

export async function startDiscoveryBackfill(hooks: {
  createClient?: () => ReturnType<typeof createDiscoveryClient>;
  connect?: DiscoveryWriterConnect;
} = {}) {
  return bootDiscoveryWriter(async (lock) => {
    const chainId = discoveryChainId();
    if (chainId !== ROBINHOOD_CHAIN_ID) {
      throw new Error(`Discovery backfill only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
    }
    return runBackfill(chainId, (hooks.createClient ?? createDiscoveryClient)(), () => lock.assertHeld());
  }, { connect: hooks.connect });
}

export async function runBackfill(chainId: number, client: ReturnType<typeof createDiscoveryClient>, assertWriterLock: () => Promise<void>) {
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`DISCOVERY_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const store = new MemoryDiscoveryStore();
  await hydrateStore(store, chainId, { swaps: false });
  seedVenues(store);
  const engine = createDiscoveryEngine(store, client);
  const poll = discoveryPollMs();
  const once = process.env.DISCOVERY_BACKFILL_ONCE !== "0";
  resetRpcRuntimeStats();
  let consecutiveFailures = 0;

  const frozen = await resolveFrozenCatalogCap(client, chainId);
  const cap = frozen.cap;
  if (!frozen.persisted) {
    await persistCheckpoint(catalogTargetCheckpoint(chainId, cap, V2_FACTORY_START.startBlock));
  }

  const v4Span = cap > V4_POOL_MANAGER_START.startBlock ? cap - V4_POOL_MANAGER_START.startBlock : 0n;
  const v2Span = cap > V2_FACTORY_START.startBlock ? cap - V2_FACTORY_START.startBlock : 0n;
  const batch = historyInitialRange();
  const plan = catalogPlan(v4Span > v2Span ? v4Span : v2Span, batch);
  if (catalogScanImpractical(v4Span > v2Span ? v4Span : v2Span, 200n)) {
    console.log(
      JSON.stringify({
        source: "discovery-backfill",
        event: "rejected_fixed_200_window",
        reason: "200-block windows would require hundreds of thousands of RPC calls",
        adaptiveBatch: batch.toString(),
        plan,
      }),
    );
  }

  console.log(
    JSON.stringify({
      source: "discovery-backfill",
      mode: "catalog",
      chainId,
      cap: cap.toString(),
      capPersisted: frozen.persisted,
      adaptiveBatch: batch.toString(),
      plan,
      v4Start: { block: V4_POOL_MANAGER_START.startBlock.toString(), tx: V4_POOL_MANAGER_START.txHash },
      v2Start: { block: V2_FACTORY_START.startBlock.toString(), tx: V2_FACTORY_START.txHash },
      targetVenue: CATALOG_TARGET_VENUE,
      readOnly: true,
    }),
  );

  const ranges: Record<HistoryVenueId, AdaptiveRange> = {
    "uniswap-v4": new AdaptiveRange(batch),
    "uniswap-v2": new AdaptiveRange(batch),
  };

  for (;;) {
    let pending = false;
    try {
      await assertWriterLock();
      for (const venueId of VENUES) {
        const range = await nextHistoryRange({
          chainId,
          venueId,
          cap,
          range: ranges[venueId],
        });
        if (range.done) {
          console.log(
            `[backfill] ${venueId} catalog complete cap=${cap.toString()} start=${provenVenueStartBlock(venueId)}`,
          );
          continue;
        }
        pending = true;
        const logs = await ingestHistoryCatalogRange(engine, client, venueId, range.from, range.to);
        ranges[venueId].observe(logs, range.to - range.from + 1n);
        const next = historyCheckpoint({
          chainId,
          venueId,
          startBlock: range.startBlock,
          toBlock: range.to,
        });
        await persistEngine(engine, { catalog: true });
        store.upsertCheckpoint(next);
        await persistCheckpoint(next);
        store.clearVolatile();
        console.log(
          `[backfill] ${venueId} ${range.from}-${range.to}/${range.cap}: ${logs} logs markets=${engine.stats.marketsCreated} assets=${engine.stats.assetsCreated} skipped=${engine.stats.skippedMalformedLogs} window=${ranges[venueId].preferred} rpcRetries=${rpcRuntimeStats.retries}`,
        );
        consecutiveFailures = 0;
      }
      if (once && !pending) break;
    } catch (err) {
      if (err instanceof WriterLockLost || err instanceof WriterFenceStale) throw err;
      consecutiveFailures += 1;
      const retryable = isRetryableRpcError(err) || isTransientDbError(err);
      console.error(
        `[backfill] ${formatRpcError(err)} failures=${consecutiveFailures} retryable=${retryable}`,
      );
      if (retryable) {
        await sleep(isStorageFullError(err) ? discoveryStoragePolicy().fullBackoffMs : Math.min(poll * 2 ** Math.min(consecutiveFailures, 8), 60_000));
        continue;
      }
      if (once && consecutiveFailures >= 25) throw err;
      await sleep(Math.min(poll * 2 * consecutiveFailures, 30_000));
      continue;
    }
    if (once && pending) continue;
    if (!pending) break;
    await sleep(poll);
  }

  const v4History = await loadCheckpoint(chainId, "uniswap-v4-history");
  const v2History = await loadCheckpoint(chainId, "uniswap-v2-history");
  console.log(
    JSON.stringify({
      source: "discovery-backfill",
      event: "catalog-checkpoints",
      v4Complete: historyScanComplete(v4History, cap),
      v2Complete: historyScanComplete(v2History, cap),
      v4Last: v4History?.lastBlock.toString() ?? null,
      v2Last: v2History?.lastBlock.toString() ?? null,
      cap: cap.toString(),
    }),
  );

  if (process.env.DISCOVERY_SKIP_ENRICH !== "1") {
    const enriched = await enrichMarketCatalog(engine, client, { persist: true });
    console.log(
      JSON.stringify({
        source: "discovery-backfill",
        event: "enrich",
        updated: enriched.updated,
        failed: enriched.failed,
      }),
    );
  }

  const recentWindow = recentWindowBlocks();
  if (process.env.DISCOVERY_SKIP_RECENT !== "1" && recentWindow > 0n) {
    const head = await withRpcRetry(() => client.getBlockNumber());
    const from = recentFromBlock(head < cap ? head : cap, recentWindow);
    const to = head < cap ? head : cap;
    if (from < to) {
      const v4Logs = await ingestRecentV4Swaps(engine, client, from, to);
      await persistEngine(engine, { mergeCandles: true });
      store.clearVolatile();
      const v2Logs = await ingestRecentV2Swaps(engine, client, from, to);
      await persistEngine(engine, { mergeCandles: true });
      store.clearVolatile();
      console.log(
        JSON.stringify({
          source: "discovery-backfill",
          event: "recent-swaps",
          from: from.toString(),
          to: to.toString(),
          v4Logs,
          v2Logs,
          swaps: engine.stats.swapsInserted,
        }),
      );
    }
  }

  const factoryPairs = await readV2FactoryPairCount(client).catch(() => null);
  const v4Markets = store.listMarkets().filter((m) => m.venueId === "uniswap-v4").length;
  const v2Markets = store.listMarkets().filter((m) => m.venueId === "uniswap-v2").length;
  const assets = store.listAssets().length;
  console.log(
    JSON.stringify({
      source: "discovery-backfill",
      event: "complete",
      cap: cap.toString(),
      v4Markets,
      v2Markets,
      assets,
      factoryPairs: factoryPairs?.toString() ?? null,
      created: engine.stats.marketsCreated,
      metadataFailures: engine.stats.metadataFailures,
    }),
  );
}

async function main() {
  await startDiscoveryBackfill();
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(formatRpcError(err));
    process.exit(1);
  });
}
