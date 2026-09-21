/**
 * Full Robinhood catalog coverage tests. Deterministic. No hosted DB. No 4663 writes.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getAddress, type Hex } from "viem";
import {
  AdaptiveRange,
  catalogScanImpractical,
  clampRange,
  estimateRpcCalls,
  HISTORY_DEFAULT_RANGE,
  HISTORY_MAX_RANGE,
  HISTORY_MIN_RANGE,
  LiveAdaptiveRange,
  LIVE_DEFAULT_RANGE,
  LIVE_MAX_RANGE,
  LIVE_MIN_RANGE,
} from "@/lib/discovery/adaptive-logs";
import { isCloudflareChallenge, isRangeTooLarge, isRateLimited, isRetryableRpcError, shouldSplitGetLogs, shrinkRange, withRpcRetry } from "@/lib/discovery/rpc";
import { isTransientDbError, withDbRetry } from "@/lib/discovery/db-retry";
import { catchUpHealth } from "@/lib/discovery/health";
import {
  CATALOG_TARGET_VENUE,
  catalogPlan,
  historyCheckpoint,
  historyScanComplete,
  isHistoryCheckpointVenue,
} from "@/lib/discovery/backfill";
import { CLASSIFICATION, METADATA_STATUS, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { DiscoveryEngine, MemoryDiscoveryStore, type MetadataResolver } from "@/lib/discovery/engine";
import { historyResumeFrom, provenVenueStartBlock, V2_FACTORY_START, V4_POOL_MANAGER_START } from "@/lib/discovery/start-blocks";
import { createCachedMetadataResolver, liveCatchUpBatch, liveIndexerHealth, prefetchBlockTimestamps } from "@/lib/discovery/live";
import { recentFromBlock, recentWindowBlocks, RECENT_DEFAULT_BLOCKS } from "@/lib/discovery/recent";
import { decideBaseQuote } from "@/lib/discovery/identity";
import { searchDiscovery } from "@/lib/discovery/view";
import { derivePoolId } from "@/lib/trading/v4/pool-key";

const ROOT = resolve(process.cwd());
const CHAIN = 4663;
const TOKEN_A = getAddress("0x1111111111111111111111111111111111111111");
const TOKEN_B = getAddress("0x2222222222222222222222222222222222222222");
const HOOKS = "0x0000000000000000000000000000000000000000" as const;
const Q96 = 2n ** 96n;

const meta: MetadataResolver = async (address) => {
  const a = address.toLowerCase();
  if (a === TOKEN_A.toLowerCase()) return { name: "Alpha", symbol: "ABC", decimals: 18, totalSupply: 10n ** 24n };
  if (a === TOKEN_B.toLowerCase()) return { name: "Beta", symbol: "XYZ", decimals: 18, totalSupply: 10n ** 24n };
  if (a === USDG_ADDRESS.toLowerCase()) return { name: "GUSD", symbol: "USDG", decimals: 6, totalSupply: 10n ** 12n };
  if (a === WETH_ADDRESS.toLowerCase()) return { name: "Wrapped Ether", symbol: "WETH", decimals: 18, totalSupply: 10n ** 24n };
  return { name: "Unknown", symbol: "UNK", decimals: 18, totalSupply: 0n };
};

function read(rel: string) {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

function engine() {
  return new DiscoveryEngine(new MemoryDiscoveryStore(), meta, () => new Date("2026-09-20T12:00:00.000Z"));
}

function poolId(currency0: string, currency1: string, fee = 3000) {
  const [c0, c1] = currency0.toLowerCase() < currency1.toLowerCase() ? [currency0, currency1] : [currency1, currency0];
  return derivePoolId({
    currency0: getAddress(c0),
    currency1: getAddress(c1),
    fee,
    tickSpacing: 60,
    hooks: HOOKS,
  });
}

async function initV4(
  eng: DiscoveryEngine,
  token0: string,
  token1: string,
  opts: { fee?: number; block?: bigint; tx?: string } = {},
) {
  const [c0, c1] = token0.toLowerCase() < token1.toLowerCase() ? [token0, token1] : [token1, token0];
  return eng.ingestV4Initialize(
    CHAIN,
    {
      poolId: poolId(c0, c1, opts.fee ?? 3000),
      currency0: getAddress(c0),
      currency1: getAddress(c1),
      fee: opts.fee ?? 3000,
      tickSpacing: 60,
      hooks: HOOKS,
      sqrtPriceX96: Q96,
      tick: 0,
    },
    {
      timestamp: new Date("2026-06-01T00:00:00.000Z"),
      txHash: (opts.tx ?? "0x20").padEnd(66, "0") as Hex,
      logIndex: 0,
      blockNumber: opts.block ?? 10_000n,
    },
  );
}

function testDeploymentToHeadPlan() {
  const head = 67_910_418n;
  const v4Span = head - V4_POOL_MANAGER_START.startBlock;
  const v2Span = head - V2_FACTORY_START.startBlock;
  assert.equal(V4_POOL_MANAGER_START.startBlock, 9070n);
  assert.equal(V2_FACTORY_START.startBlock, 8928n);
  assert.ok(catalogScanImpractical(v4Span, 200n), "200-block windows are not practical");
  assert.equal(catalogScanImpractical(v4Span, HISTORY_DEFAULT_RANGE), false);
  const plan = catalogPlan(v4Span, HISTORY_DEFAULT_RANGE);
  assert.ok(plan.estimatedLogCalls < 200);
  assert.ok(estimateRpcCalls(v2Span, 200n) > 300_000);
}

function testAdaptiveRange() {
  const range = new AdaptiveRange(2_000_000n);
  const first = range.next(9070n, 10_000_000n);
  assert.ok(first);
  assert.equal(first.from, 9070n);
  assert.equal(first.to, 9070n + 2_000_000n - 1n);
  range.observe(9_500, 2_000_000n);
  assert.ok(range.preferred < 2_000_000n);
  range.observe(10, 500_000n);
  assert.ok(range.preferred > HISTORY_MIN_RANGE);
  const tiny = new AdaptiveRange(100n);
  assert.equal(tiny.preferred, HISTORY_MIN_RANGE);
  assert.equal(clampRange(9_000_000n), HISTORY_MAX_RANGE);
  assert.equal(isRangeTooLarge({ message: "logs matched by query exceeds limit of 10000" }), true);
  assert.equal(isRangeTooLarge({ message: "query returned more than 10000 results" }), true);
  assert.equal(
    isRangeTooLarge({
      message: "An unknown RPC error occurred.",
      details: "logs matched by query exceeds limit of 10000",
    }),
    true,
  );
  assert.equal(
    isRetryableRpcError({
      message: "An unknown RPC error occurred.",
      details: "logs matched by query exceeds limit of 10000",
    }),
    false,
  );
  assert.equal(
    shouldSplitGetLogs(
      { message: "An unknown RPC error occurred.", details: "logs matched by query exceeds limit of 10000" },
      8_000n,
    ),
    true,
  );
}

function testCheckpointResumeAndComplete() {
  const start = provenVenueStartBlock("uniswap-v4");
  assert.equal(historyResumeFrom(undefined, start), 9070n);
  assert.equal(historyResumeFrom({ lastBlock: 5_000_000n, safeBlock: 4_999_992n }, start), 5_000_001n);
  assert.equal(historyScanComplete({ lastBlock: 67_000_000n }, 67_000_001n), true);
  assert.equal(historyScanComplete({ lastBlock: 66_000_000n }, 67_000_001n), false);
  assert.equal(historyScanComplete(undefined, 67_000_001n), false);
  const cp = historyCheckpoint({ chainId: CHAIN, venueId: "uniswap-v4", startBlock: start, toBlock: 20_000n });
  assert.equal(cp.venueId, "uniswap-v4-history");
  assert.equal(isHistoryCheckpointVenue("uniswap-v4-history"), true);
  assert.equal(isHistoryCheckpointVenue("uniswap-v4"), false);
  assert.equal(isHistoryCheckpointVenue(CATALOG_TARGET_VENUE), true);
  const live = read("indexer/discovery/index.ts");
  const backfill = read("indexer/discovery/backfill.ts");
  assert.doesNotMatch(live, /uniswap-v4-history/);
  assert.match(backfill, /uniswap-v4-history/);
  assert.match(backfill, /ingestHistoryCatalogRange|ingestV4CatalogRange|catalog/);
  assert.doesNotMatch(backfill, /discoveryBatchSize\(\)/);
}

function testLiveCatchUpCoexists() {
  assert.equal(liveCatchUpBatch(2_000_000n), LIVE_DEFAULT_RANGE);
  assert.equal(liveCatchUpBatch(50_000n), LIVE_DEFAULT_RANGE);
  assert.ok(liveCatchUpBatch(100n) <= 200n);
  assert.equal(liveCatchUpBatch(2_000_000n, 3), 100n);
  const stalled = liveIndexerHealth({
    head: 68_000_000n,
    lastBlock: 66_409_604n,
    updatedAtMs: 0,
    nowMs: 180_000,
  });
  assert.equal(stalled.stalled, true);
  assert.ok(stalled.behind > 1_000_000n);
  const live = read("indexer/discovery/index.ts");
  assert.match(live, /liveCatchUpBatch/);
  assert.match(live, /behindHead/);
  assert.match(live, /stalled/);
  assert.match(live, /formatRpcError/);
  assert.match(live, /if \(cp\) store.upsertCheckpoint\(cp\)/);
  assert.match(live, /hydrateStore\(store, chainId, \{ swaps: false \}\)/);
  assert.match(live, /LiveAdaptiveRange/);
  assert.match(live, /splitStreak/);
  assert.match(live, /persistMs/);
  assert.doesNotMatch(live, /uniswap-v4-history/);
}

function testAdaptiveLiveWindowsAndNoSkippedRanges() {
  const dense = new LiveAdaptiveRange(800n);
  dense.observe(2_964, 800n);
  assert.equal(dense.preferred, 800n);
  const live = new LiveAdaptiveRange(800n);
  assert.equal(live.preferred, 800n);
  live.observe(100, 800n);
  assert.ok(live.preferred > 800n);
  const grown = live.preferred;
  live.observe(9_000, grown);
  assert.ok(live.preferred < grown);
  live.observe(100, live.preferred);
  assert.ok(live.preferred <= LIVE_MAX_RANGE);
  const tiny = new LiveAdaptiveRange(1n);
  assert.equal(tiny.preferred, LIVE_MIN_RANGE);

  let from = 66_475_634n;
  const cap = from + 5_000n;
  let covered = 0n;
  const window = new LiveAdaptiveRange(800n);
  while (from < cap) {
    const win = window.next(from, cap);
    assert.ok(win);
    assert.equal(win.from, from);
    covered += win.to - win.from + 1n;
    from = win.to + 1n;
  }
  assert.equal(covered, 5_000n);
  assert.equal(from, cap);

  const parts = shrinkRange(100n, 250n);
  assert.equal(parts[0]?.from, 100n);
  assert.equal(parts[1]?.to, 250n);
  assert.equal(parts[1]?.from, parts[0]!.to + 1n);
}

async function testRpc403AndDbP1001Retry() {
  assert.equal(isCloudflareChallenge({ status: 403, message: "Just a moment..." }), true);
  assert.equal(isRetryableRpcError({ status: 403, message: "Just a moment..." }), true);
  assert.equal(shouldSplitGetLogs({ status: 403, message: "Just a moment..." }, 8_000n), false);
  const waits: number[] = [];
  let limited = 0;
  await withRpcRetry(
    async () => {
      limited += 1;
      if (limited < 2) {
        const err = new Error("Rate Limit Hit, limit will reset in 60 seconds");
        (err as { status?: number }).status = 429;
        throw err;
      }
      return true;
    },
    { retries: 3, baseDelayMs: 1, maxDelayMs: 2, sleep: async (ms) => { waits.push(ms); } },
  );
  assert.equal(limited, 2);
  assert.ok(waits[0]! >= 60_000);
  assert.equal(isTransientDbError({ code: "P1001" }), true);
  let rpcAttempts = 0;
  await withRpcRetry(
    async () => {
      rpcAttempts += 1;
      if (rpcAttempts < 3) {
        const err = new Error("Just a moment...");
        (err as { status?: number }).status = 403;
        throw err;
      }
      return true;
    },
    { retries: 5, baseDelayMs: 1, maxDelayMs: 2, sleep: async () => undefined },
  );
  assert.equal(rpcAttempts, 3);
  let dbAttempts = 0;
  const value = await withDbRetry(
    async () => {
      dbAttempts += 1;
      if (dbAttempts < 3) {
        const err = new Error("Can't reach database server");
        (err as { code?: string }).code = "P1001";
        throw err;
      }
      return 9;
    },
    { retries: 5, baseDelayMs: 1, maxDelayMs: 2, sleep: async () => undefined },
  );
  assert.equal(value, 9);
  assert.equal(dbAttempts, 3);
}

function testCatchUpHealth() {
  const pass = catchUpHealth({ workerBlocks: 80_000, chainBlocks: 36_000, elapsedMs: 3_600_000 });
  assert.equal(pass.backlogShrinking, true);
  assert.ok(pass.workerBlocksPerHour > pass.chainBlocksPerHour);
  const fail = catchUpHealth({ workerBlocks: 5_000, chainBlocks: 36_000, elapsedMs: 3_600_000 });
  assert.equal(fail.backlogShrinking, false);
}

async function testMetadataCacheAndPrefetch() {
  const store = new MemoryDiscoveryStore();
  const address = TOKEN_A.toLowerCase();
  store.upsertAsset({
    id: `${CHAIN}:${address}`,
    chainId: CHAIN,
    address: TOKEN_A,
    normalizedAddress: address,
    name: "Alpha",
    symbol: "ABC",
    decimals: 18,
    totalSupply: "1000",
    firstSeenBlock: 1n,
    firstSeenAt: new Date("2026-09-01T00:00:00.000Z"),
    source: "test",
    metadataStatus: METADATA_STATUS.RESOLVED,
    metadataError: null,
  });
  let fetches = 0;
  const resolver = createCachedMetadataResolver(store, async () => {
    fetches += 1;
    return {
      name: "Alpha",
      symbol: "ABC",
      decimals: 18,
      totalSupply: "1000",
      status: METADATA_STATUS.RESOLVED,
      error: null,
    };
  });
  await resolver(TOKEN_A);
  await resolver(TOKEN_A);
  assert.equal(fetches, 0);

  const seen: string[] = [];
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
      seen.push(blockNumber.toString());
      return { timestamp: 1_700_000_000n };
    },
  };
  const cache = new Map<bigint, Date>();
  cache.set(1n, new Date(0));
  await prefetchBlockTimestamps(client as never, cache, [1n, 2n, 2n, 3n], 2);
  assert.deepEqual(seen.sort(), ["2", "3"]);
  assert.ok(cache.has(2n) && cache.has(3n));
}

function testCheckpointOnlyAfterPersist() {
  const persist = read("lib/discovery/persist.ts");
  const candle = persist.indexOf("await mapPool(candles");
  const checkpoint = persist.indexOf("for (const cp of checkpoints) await persistCheckpointRow(cp)");
  assert.ok(candle >= 0 && checkpoint > candle);
  assert.match(persist, /mapPool\(markets/);
  assert.match(persist, /mapPool\(candles/);
  const live = read("indexer/discovery/index.ts");
  assert.match(live, /skipCandles: catchUp/);
  assert.match(persist, /skipCandles/);
  assert.match(live, /if \(cp\) store.upsertCheckpoint\(cp\)/);
  const backfill = read("indexer/discovery/backfill.ts");
  assert.match(backfill, /await persistEngine\(engine, \{ catalog: true \}\);/);
  assert.match(backfill, /isTransientDbError/);
  assert.match(backfill, /if \(retryable\)/);
  assert.match(read("lib/discovery/venues.ts"), /ROBINHOOD_MAINNET_RPC_FALLBACK_URL/);
  assert.match(read("lib/discovery/live.ts"), /fallback\(/);
  assert.match(read("lib/discovery/live.ts"), /batch: false/);
  assert.match(read("lib/discovery/live.ts"), /prefetchBlockTimestamps/);
}

function testRecentWindowNotGenesis() {
  assert.equal(RECENT_DEFAULT_BLOCKS, 3_927_000n);
  assert.equal(recentFromBlock(67_000_000n, RECENT_DEFAULT_BLOCKS), 67_000_000n - RECENT_DEFAULT_BLOCKS);
  assert.ok(recentWindowBlocks() === 0n || recentWindowBlocks() <= 20_000_000n);
  const recent = read("lib/discovery/recent.ts");
  assert.match(recent, /ingestRecentSwapsForMarket/);
  assert.match(read("lib/discovery/on-demand.ts"), /fillRecentSwapsIfEmpty/);
}

async function testMarketExistsWithoutSwaps() {
  const eng = engine();
  const market = await initV4(eng, TOKEN_A, WETH_ADDRESS, { block: 12_000n, tx: "0x30" });
  assert.equal(eng.store.listSwaps(market.id).length, 0);
  assert.equal(market.venueId, "uniswap-v4");
  assert.equal(market.tradeCount, 0);
  assert.ok(market.createdBlock === 12_000n);
}

async function testAssetOneToManyAndSearch() {
  const eng = engine();
  const v4Eth = await initV4(eng, TOKEN_A, WETH_ADDRESS, { block: 12_000n, tx: "0x31" });
  const v4Usd = await initV4(eng, TOKEN_A, USDG_ADDRESS, { fee: 500, block: 12_100n, tx: "0x32" });
  await eng.ingestV2PairCreated(
    CHAIN,
    { token0: TOKEN_A, token1: WETH_ADDRESS, pair: getAddress("0x3333333333333333333333333333333333333333") },
    {
      timestamp: new Date("2026-06-02T00:00:00.000Z"),
      txHash: "0x33".padEnd(66, "0") as Hex,
      logIndex: 0,
      blockNumber: 9_000n,
    },
  );
  const assets = eng.store.listAssets();
  const abc = assets.filter((a) => a.symbol === "ABC");
  assert.equal(abc.length, 1);
  const markets = eng.store.listMarkets();
  assert.equal(markets.length, 3);
  const byAbc = markets.filter((m) => m.baseAssetId === abc[0]!.id || m.quoteAssetId === abc[0]!.id);
  assert.equal(byAbc.length, 3);

  const bySymbol = searchDiscovery({ q: "ABC", assets, markets });
  assert.ok(bySymbol.markets.length >= 2);
  const byCa = searchDiscovery({ q: TOKEN_A.toLowerCase(), assets, markets });
  assert.ok(byCa.markets.length >= 2);
  const byPool = searchDiscovery({ q: v4Eth.poolId, assets, markets });
  assert.equal(byPool.markets[0]?.poolId, v4Eth.poolId);
  const byPair = searchDiscovery({ q: "0x3333333333333333333333333333333333333333", assets, markets });
  assert.equal(byPair.markets[0]?.venueId, "uniswap-v2");
  assert.equal(v4Usd.classification, CLASSIFICATION.UNISWAP_V4);
  assert.equal(decideBaseQuote(TOKEN_A, WETH_ADDRESS).quote.toLowerCase(), WETH_ADDRESS.toLowerCase());
}

async function testDuplicatePrevention() {
  const eng = engine();
  const first = await initV4(eng, TOKEN_A, WETH_ADDRESS, { block: 12_000n, tx: "0x40" });
  const second = await initV4(eng, TOKEN_A, WETH_ADDRESS, { block: 99_000n, tx: "0x41" });
  assert.equal(first.id, second.id);
  assert.equal(eng.store.listMarkets().length, 1);
  assert.equal(second.createdBlock, 12_000n);
  assert.equal(eng.stats.marketsCreated, 1);
}

function testRpcRetryAndPairFiFirstStillPresent() {
  assert.equal(isRateLimited({ status: 429 }), true);
  assert.match(read("lib/discovery/rpc.ts"), /rate limit/);
  assert.match(read("lib/home/markets.ts"), /board === \"all\" && venue === \"all\"/);
  assert.match(read("lib/home/markets.ts"), /pairSlice/);
  assert.match(read("lib/discovery/adaptive-logs.ts"), /retries: 6/);
  assert.match(read("lib/discovery/adaptive-logs.ts"), /timeoutOrRange/);
}

function testNoGiantClientPayload() {
  assert.match(read("lib/home/markets.ts"), /HOME_MAX_LIMIT|clampHomeLimit/);
  assert.match(read("app/api/home/markets/route.ts"), /listHomeMarkets/);
  assert.equal(existsSync(resolve(ROOT, "lib/discovery/adaptive-logs.ts")), true);
  assert.equal(existsSync(resolve(ROOT, "lib/discovery/enrich.ts")), true);
}

async function main() {
  testDeploymentToHeadPlan();
  testAdaptiveRange();
  testCheckpointResumeAndComplete();
  testLiveCatchUpCoexists();
  testAdaptiveLiveWindowsAndNoSkippedRanges();
  await testRpc403AndDbP1001Retry();
  testCatchUpHealth();
  await testMetadataCacheAndPrefetch();
  testCheckpointOnlyAfterPersist();
  testRecentWindowNotGenesis();
  await testMarketExistsWithoutSwaps();
  await testAssetOneToManyAndSearch();
  await testDuplicatePrevention();
  testRpcRetryAndPairFiFirstStillPresent();
  testNoGiantClientPayload();
  console.log("validate-historical-coverage: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
