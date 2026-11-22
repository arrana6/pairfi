/**
 * Deterministic Robinhood market discovery tests. No hosted DB, no mainnet writes.
 */
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, getAddress, parseAbiItem, toEventSelector, type Hex } from "viem";
import { derivePoolId } from "@/lib/trading/v4/pool-key";
import { CLASSIFICATION, SWAP_SIDE, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import {
  DiscoveryEngine,
  MemoryDiscoveryStore,
  type MetadataResolver,
} from "@/lib/discovery/engine";
import {
  decodeV2PairCreated,
  decodeV4Initialize,
  decodeV4Swap,
  V2_PAIR_CREATED_EVENT,
  V2_PAIR_CREATED_EVENT_UNNAMED,
  V2_PAIR_CREATED_TOPIC,
  V4_INITIALIZE_EVENT,
  V4_SWAP_EVENT,
} from "@/lib/discovery/events";
import { decideBaseQuote, marketKey, parseMarketKey } from "@/lib/discovery/identity";
import { resolveTokenMetadata, sanitizeTokenString } from "@/lib/discovery/metadata";
import { canonicalQuoteUsd, quotePerBaseFromSqrt } from "@/lib/discovery/pricing";
import { fitSqlDecimal } from "@/lib/decimal-plain";
import { DISCOVERY_ONCE_RETRY_LIMIT, formatRpcError, isCloudflareChallenge, isPersistentTransportRpcError, isRangeTooLarge, isRateLimited, isRetryableRpcError, onceModeShouldStop, shouldSplitGetLogs, withRpcRetry } from "@/lib/discovery/rpc";
import { marketVenueParents } from "@/lib/discovery/persist";
import { seedVenueRecords } from "@/lib/discovery/venues";
import { isTransientDbError, withDbRetry } from "@/lib/discovery/db-retry";
import { orderMarketsNewestFirst, pairGraph, pairPassport, searchDiscovery } from "@/lib/discovery/view";
import { discoveryIntervals } from "@/lib/discovery/candles";
import { checkpointId } from "@/lib/discovery/identity";
import { nextCheckpoint, resumeFromCheckpoint } from "@/lib/discovery/live";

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
  if (a.includes("bad")) throw new Error("revert");
  return { name: "Unknown", symbol: "UNK", decimals: 18, totalSupply: 0n };
};

function engine(resolver: MetadataResolver = meta, now = () => new Date("2026-09-18T12:00:00.000Z")) {
  return new DiscoveryEngine(new MemoryDiscoveryStore(), resolver, now);
}

function poolId(currency0: string, currency1: string, fee = 3000, tickSpacing = 60) {
  const [c0, c1] = currency0.toLowerCase() < currency1.toLowerCase() ? [currency0, currency1] : [currency1, currency0];
  return derivePoolId({
    currency0: getAddress(c0),
    currency1: getAddress(c1),
    fee,
    tickSpacing,
    hooks: HOOKS,
  });
}

async function initMarket(
  eng: DiscoveryEngine,
  token0: string,
  token1: string,
  opts: { fee?: number; block?: bigint; ts?: Date; tx?: string; log?: number } = {},
) {
  const [c0, c1] = token0.toLowerCase() < token1.toLowerCase() ? [token0, token1] : [token1, token0];
  const id = poolId(c0, c1, opts.fee ?? 3000);
  return eng.ingestV4Initialize(
    CHAIN,
    {
      poolId: id,
      currency0: getAddress(c0),
      currency1: getAddress(c1),
      fee: opts.fee ?? 3000,
      tickSpacing: 60,
      hooks: HOOKS,
      sqrtPriceX96: Q96,
      tick: 0,
    },
    {
      timestamp: opts.ts ?? new Date("2026-09-18T11:00:00.000Z"),
      txHash: (opts.tx ?? "0xabc0000000000000000000000000000000000000000000000000000000000001") as Hex,
      logIndex: opts.log ?? 0,
      blockNumber: opts.block ?? 100n,
    },
  );
}

function testMetadataSanitization() {
  const html = resolveTokenMetadata({
    name: '<script>alert(1)</script>Evil',
    symbol: "HACK<img>",
    decimals: 18,
    totalSupply: 1n,
  });
  assert.equal(html.name?.includes("<"), false);
  assert.equal(html.symbol?.includes("<"), false);
  assert.ok(html.status === "UNSAFE" || html.status === "PARTIAL" || html.status === "RESOLVED");

  const huge = sanitizeTokenString("x".repeat(10_000));
  assert.ok(huge && huge.length <= 64);

  const badDec = resolveTokenMetadata({ name: "A", symbol: "A", decimals: 99, totalSupply: 1n });
  assert.notEqual(badDec.decimals, 99);
  assert.equal(badDec.status, "PARTIAL");

  const bytes32 = sanitizeTokenString("0x4142430000000000000000000000000000000000000000000000000000000000");
  assert.equal(bytes32, "ABC");

  const failed = resolveTokenMetadata({});
  assert.equal(failed.status, "FAILED");
}

function testQuoteIdentity() {
  assert.equal(CLASSIFICATION.UNISWAP_V4, "UNISWAP_V4");
  const usdgWeth = decideBaseQuote(USDG_ADDRESS, WETH_ADDRESS);
  assert.equal(usdgWeth.quote.toLowerCase(), USDG_ADDRESS.toLowerCase());
  assert.equal(usdgWeth.base.toLowerCase(), WETH_ADDRESS.toLowerCase());

  const abcUsdg = decideBaseQuote(TOKEN_A, USDG_ADDRESS);
  assert.equal(abcUsdg.quote.toLowerCase(), USDG_ADDRESS.toLowerCase());
  assert.equal(abcUsdg.base.toLowerCase(), TOKEN_A.toLowerCase());

  const unknown = decideBaseQuote(TOKEN_A, TOKEN_B);
  assert.equal(unknown.reason, "address_sort");
  assert.equal(canonicalQuoteUsd(TOKEN_A, "3000"), null);
  assert.equal(canonicalQuoteUsd(USDG_ADDRESS, null), "1");
}

async function testPoolDiscoveryAndReplay() {
  const eng = engine();
  const first = await initMarket(eng, TOKEN_A, WETH_ADDRESS);
  const again = await initMarket(eng, TOKEN_A, WETH_ADDRESS);
  assert.equal(first.id, again.id);
  assert.equal(eng.stats.marketsCreated, 1);
  assert.equal(eng.store.listMarkets().length, 1);
  assert.equal(first.classification, CLASSIFICATION.UNISWAP_V4);
  assert.equal(first.venueId, "uniswap-v4");
}

async function testMalformedErc20DoesNotStopIndexer() {
  const resolver: MetadataResolver = async (address) => {
    if (address.toLowerCase() === TOKEN_A.toLowerCase()) throw new Error("revert name()");
    return meta(address);
  };
  const eng = engine(resolver);
  const market = await initMarket(eng, TOKEN_A, WETH_ADDRESS);
  assert.ok(market);
  assert.equal(eng.store.listMarkets().length, 1);
  const asset = eng.store.getAsset(`${CHAIN}:${TOKEN_A.toLowerCase()}`);
  assert.ok(asset);
  assert.equal(asset.metadataStatus, "FAILED");
}

async function testMultiVenueIdentity() {
  const eng = engine();
  const v4 = await initMarket(eng, TOKEN_A, WETH_ADDRESS);
  await eng.ingestV2PairCreated(
    CHAIN,
    { token0: TOKEN_A, token1: WETH_ADDRESS, pair: getAddress("0x3333333333333333333333333333333333333333") },
    {
      timestamp: new Date("2026-09-18T11:01:00.000Z"),
      txHash: "0xabc0000000000000000000000000000000000000000000000000000000000002",
      logIndex: 1,
      blockNumber: 101n,
    },
  );
  const markets = eng.store.listMarkets();
  assert.equal(markets.length, 2);
  const keys = new Set(markets.map((m) => m.marketKey));
  assert.equal(keys.size, 2);
  assert.ok([...keys].some((k) => k.includes("uniswap-v4")));
  assert.ok([...keys].some((k) => k.includes("uniswap-v2")));
  assert.notEqual(v4.classification, CLASSIFICATION.PAIRFI_NATIVE);
  const v2 = markets.find((m) => m.venueId === "uniswap-v2")!;
  assert.equal(v2.classification, CLASSIFICATION.OTHER_SUPPORTED_DEX);
}

async function testSameTokenMultipleQuotes() {
  const eng = engine();
  await initMarket(eng, TOKEN_A, WETH_ADDRESS, { tx: "0x1".padEnd(66, "0") as Hex });
  await initMarket(eng, TOKEN_A, USDG_ADDRESS, { fee: 500, tx: "0x2".padEnd(66, "0") as Hex, log: 2, block: 102n });
  const related = eng.store.listMarkets().filter((m) => m.baseAssetId.endsWith(TOKEN_A.toLowerCase()) || m.quoteAssetId.endsWith(TOKEN_A.toLowerCase()));
  assert.equal(related.length, 2);
  const quotes = new Set(related.map((m) => m.quoteAssetId));
  assert.equal(quotes.size, 2);
}

async function testSwapAndOhlcv() {
  const eng = engine();
  const market = await initMarket(eng, TOKEN_A, USDG_ADDRESS);
  const baseIs0 = TOKEN_A.toLowerCase() < USDG_ADDRESS.toLowerCase();
  const swap = await eng.ingestV4Swap(
    CHAIN,
    {
      poolId: market.poolId as Hex,
      sender: getAddress("0x4444444444444444444444444444444444444444"),
      amount0: baseIs0 ? 1_000_000_000_000_000_000n : -1_000_000n,
      amount1: baseIs0 ? -1_000_000n : 1_000_000_000_000_000_000n,
      sqrtPriceX96: Q96,
      liquidity: 12345n,
      tick: 0,
      fee: 3000,
    },
    {
      timestamp: new Date("2026-09-18T11:00:30.000Z"),
      txHash: "0xdef0000000000000000000000000000000000000000000000000000000000001",
      logIndex: 4,
      blockNumber: 110n,
      txFrom: getAddress("0x5555555555555555555555555555555555555555"),
    },
  );
  assert.ok(swap);
  assert.equal(swap.side === SWAP_SIDE.BUY || swap.side === SWAP_SIDE.SELL, true);
  assert.ok(swap.priceQuote);
  assert.equal(swap.priceUsd != null, true);
  const replay = await eng.ingestV4Swap(
    CHAIN,
    {
      poolId: market.poolId as Hex,
      sender: swap.sender as Hex,
      amount0: BigInt(swap.amount0),
      amount1: BigInt(swap.amount1),
      sqrtPriceX96: Q96,
      liquidity: 12345n,
      tick: 0,
      fee: 3000,
    },
    {
      timestamp: new Date("2026-09-18T11:00:30.000Z"),
      txHash: swap.txHash,
      logIndex: swap.logIndex,
      blockNumber: 110n,
    },
  );
  assert.equal(eng.stats.swapsInserted, 1);
  assert.equal(eng.stats.swapsDuplicate, 1);
  assert.equal(replay?.id, swap.id);

  for (const interval of discoveryIntervals()) {
    const candles = eng.store.listCandles(market.id, interval);
    assert.equal(candles.length, 1, interval);
    assert.equal(candles[0].txCount, 1);
    assert.ok(Number(candles[0].open) > 0);
  }
}

async function testCheckpointRestart() {
  const first = engine();
  const market = await initMarket(first, TOKEN_A, WETH_ADDRESS);
  await first.ingestV4Swap(
    CHAIN,
    {
      poolId: market.poolId as Hex,
      sender: getAddress("0x4444444444444444444444444444444444444444"),
      amount0: -1n,
      amount1: 1n,
      sqrtPriceX96: Q96,
      liquidity: 1n,
      tick: 0,
      fee: 3000,
    },
    {
      timestamp: new Date("2026-09-18T11:00:30.000Z"),
      txHash: "0xaaa0000000000000000000000000000000000000000000000000000000000001",
      logIndex: 1,
      blockNumber: 200n,
    },
  );
  const cp = nextCheckpoint({ chainId: CHAIN, venueId: "uniswap-v4", startBlock: 90n, toBlock: 200n });
  first.store.upsertCheckpoint(cp);
  const loaded = first.store.getCheckpoint(checkpointId(CHAIN, "uniswap-v4"));
  assert.ok(loaded);
  assert.equal(loaded.lastBlock, 200n);
  assert.ok(loaded.safeBlock <= 200n);

  const slidingLookback = 500n;
  const resumed = resumeFromCheckpoint(loaded, null, slidingLookback);
  assert.equal(resumed, loaded.safeBlock + 1n);

  const restarted = new DiscoveryEngine(first.store, meta);
  await restarted.ingestV4Swap(
    CHAIN,
    {
      poolId: market.poolId as Hex,
      sender: getAddress("0x4444444444444444444444444444444444444444"),
      amount0: -1n,
      amount1: 1n,
      sqrtPriceX96: Q96,
      liquidity: 1n,
      tick: 0,
      fee: 3000,
    },
    {
      timestamp: new Date("2026-09-18T11:00:30.000Z"),
      txHash: "0xaaa0000000000000000000000000000000000000000000000000000000000001",
      logIndex: 1,
      blockNumber: 200n,
    },
  );
  assert.equal(restarted.store.listSwaps(market.id).length, 1);
}

async function testSearchAndGraphPassport() {
  const eng = engine();
  await initMarket(eng, TOKEN_A, WETH_ADDRESS);
  await initMarket(eng, TOKEN_A, USDG_ADDRESS, { fee: 500, tx: "0xb".padEnd(66, "0") as Hex, log: 3 });
  await eng.ingestPairFiNativeMarket({
    chainId: CHAIN,
    pairId: "0x9999999999999999999999999999999999999999999999999999999999999999",
    base: TOKEN_A,
    quote: USDG_ADDRESS,
    createdBlock: 50n,
    createdAt: new Date("2026-09-18T10:00:00.000Z"),
    txHash: "0xccc0000000000000000000000000000000000000000000000000000000000001",
    logIndex: 0,
    factory: "0x0000000000000000000000000000000000000000",
  });
  const assets = eng.store.listAssets();
  const markets = eng.store.listMarkets();
  const byAddr = searchDiscovery({ q: TOKEN_A, assets, markets });
  assert.ok(byAddr.assets.some((a) => a.normalizedAddress === TOKEN_A.toLowerCase()));
  assert.ok(byAddr.markets.length >= 2);
  const bySym = searchDiscovery({ q: "abc", assets, markets });
  assert.ok(bySym.assets.some((a) => a.symbol === "ABC"));
  const v4 = markets.find((m) => m.venueId === "uniswap-v4")!;
  const byPool = searchDiscovery({ q: v4.poolId, assets, markets });
  assert.ok(byPool.markets.some((m) => m.poolId === v4.poolId));

  const asset = eng.store.getAsset(`${CHAIN}:${TOKEN_A.toLowerCase()}`)!;
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const venueMap = new Map(eng.store.listVenues().map((v) => [v.id, v]));
  const graph = pairGraph({ asset, markets, assets: assetMap, venues: venueMap });
  assert.equal(graph.asset.symbol, "ABC");
  assert.ok(graph.marketCount >= 3);
  assert.ok(graph.relationships.every((r) => r.classification && r.marketKey && r.venueId && r.poolId && r.pair));
  const native = graph.relationships.find((r) => r.classification === CLASSIFICATION.PAIRFI_NATIVE);
  const uni = graph.relationships.find((r) => r.classification === CLASSIFICATION.UNISWAP_V4);
  assert.ok(native);
  assert.ok(uni);
  const passport = pairPassport({ asset, markets, assets: assetMap, venues: venueMap });
  assert.equal(passport.token.address.toLowerCase(), TOKEN_A.toLowerCase());
  assert.ok(!("riskScore" in passport));
  assert.ok(!("safetyScore" in passport));
  assert.ok(passport.markets.length >= 3);
  assert.equal(passport.token.verificationLabel, "Unknown");
}

function testEventRoundtrip() {
  const id = poolId(TOKEN_A, WETH_ADDRESS);
  const currency0 = TOKEN_A.toLowerCase() < WETH_ADDRESS.toLowerCase() ? TOKEN_A : WETH_ADDRESS;
  const currency1 = TOKEN_A.toLowerCase() < WETH_ADDRESS.toLowerCase() ? WETH_ADDRESS : TOKEN_A;
  const initTopics = encodeEventTopics({
    abi: [V4_INITIALIZE_EVENT],
    eventName: "Initialize",
    args: { id, currency0, currency1 },
  });
  const initData = encodeAbiParameters(
    [{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }],
    [3000, 60, HOOKS, Q96, 0],
  );
  const decoded = decodeV4Initialize({ data: initData, topics: initTopics as [Hex, ...Hex[]] });
  assert.ok(decoded);
  assert.equal(decoded.poolId.toLowerCase(), id.toLowerCase());

  const swapTopics = encodeEventTopics({
    abi: [V4_SWAP_EVENT],
    eventName: "Swap",
    args: { id, sender: getAddress("0x4444444444444444444444444444444444444444") },
  });
  const swapData = encodeAbiParameters(
    [{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }],
    [-10n, 20n, Q96, 99n, 1, 3000],
  );
  const swap = decodeV4Swap({ data: swapData, topics: swapTopics as [Hex, ...Hex[]] });
  assert.ok(swap);
  assert.equal(swap.liquidity, 99n);

  const pair = getAddress("0x3333333333333333333333333333333333333333");
  const pairTopics = encodeEventTopics({
    abi: [V2_PAIR_CREATED_EVENT],
    eventName: "PairCreated",
    args: { token0: TOKEN_A, token1: WETH_ADDRESS },
  });
  const pairData = encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [pair, 1n],
  );
  const created = decodeV2PairCreated({ data: pairData, topics: pairTopics as [Hex, ...Hex[]] });
  assert.ok(created);
  assert.equal(created.token0.toLowerCase(), TOKEN_A.toLowerCase());
  assert.equal(created.pair.toLowerCase(), pair.toLowerCase());
  assert.equal(decodeV2PairCreated({ data: pairData, topics: [pairTopics[0] as Hex] }), null);

  assert.equal(toEventSelector(V2_PAIR_CREATED_EVENT).toLowerCase(), V2_PAIR_CREATED_TOPIC.toLowerCase());
  assert.equal(toEventSelector(V2_PAIR_CREATED_EVENT_UNNAMED).toLowerCase(), V2_PAIR_CREATED_TOPIC.toLowerCase());

  const unnamedAbi = parseAbiItem(
    "event PairCreated(address indexed token0, address indexed token1, address pair, uint256)",
  );
  const unnamedTopics = encodeEventTopics({
    abi: [unnamedAbi],
    eventName: "PairCreated",
    args: { token0: TOKEN_A, token1: WETH_ADDRESS },
  });
  const fromUnnamedShape = decodeV2PairCreated({ data: pairData, topics: unnamedTopics as [Hex, ...Hex[]] });
  assert.ok(fromUnnamedShape);
  assert.equal(fromUnnamedShape.token0.toLowerCase(), TOKEN_A.toLowerCase());
  assert.equal(fromUnnamedShape.token1.toLowerCase(), WETH_ADDRESS.toLowerCase());
  assert.equal(fromUnnamedShape.pair.toLowerCase(), pair.toLowerCase());

  const fromTupleArgs = decodeV2PairCreated({
    data: "0x",
    topics: [],
    args: [TOKEN_A, WETH_ADDRESS, pair, 7n],
  });
  assert.ok(fromTupleArgs);
  assert.equal(fromTupleArgs.pair.toLowerCase(), pair.toLowerCase());
}

async function testRpcRetry() {
  let n = 0;
  const value = await withRpcRetry(
    async () => {
      n += 1;
      if (n < 3) {
        const err = new Error("429 too many requests");
        (err as { status?: number }).status = 429;
        throw err;
      }
      return 7;
    },
    { retries: 5, baseDelayMs: 1, maxDelayMs: 2, sleep: async () => undefined },
  );
  assert.equal(value, 7);
  assert.equal(n, 3);
  assert.equal(isRateLimited({ status: 429 }), true);
  assert.equal(isRetryableRpcError({ message: "timeout" }), true);
  const enotfound = { message: "HTTP request failed.", cause: { message: "fetch failed", cause: { code: "ENOTFOUND" } } };
  assert.equal(isRetryableRpcError(enotfound), true);
  assert.equal(isPersistentTransportRpcError(enotfound), true);
  assert.equal(onceModeShouldStop(enotfound, 1, true), true);
  assert.equal(onceModeShouldStop({ message: "getaddrinfo EAI_AGAIN rpc.example.invalid" }, 1, true), true);
  assert.equal(onceModeShouldStop({ code: "ECONNREFUSED", message: "connect ECONNREFUSED" }, 1, true), true);
  assert.equal(isPersistentTransportRpcError({ status: 429, message: "rate limit" }), false);
  assert.equal(onceModeShouldStop({ status: 429, message: "rate limit" }, 1, true), false);
  assert.equal(onceModeShouldStop({ message: "timeout" }, DISCOVERY_ONCE_RETRY_LIMIT - 1, true), false);
  assert.equal(onceModeShouldStop({ message: "timeout" }, DISCOVERY_ONCE_RETRY_LIMIT, true), true);
  assert.equal(onceModeShouldStop({ message: "execution reverted" }, 1, false), true);
  assert.equal(isRetryableRpcError({ message: "An unknown RPC error occurred." }), true);
  assert.equal(isCloudflareChallenge({ status: 403, message: "Just a moment..." }), true);
  assert.equal(isRetryableRpcError({ status: 403, message: "Just a moment..." }), true);
  assert.equal(shouldSplitGetLogs({ status: 403, message: "Just a moment..." }, 8_000n), false);
  assert.equal(isTransientDbError({ code: "P1001", message: "Can't reach database server" }), true);
  let dbAttempts = 0;
  const recovered = await withDbRetry(
    async () => {
      dbAttempts += 1;
      if (dbAttempts < 3) {
        const err = new Error("Can't reach database server at `ep-example`");
        (err as { code?: string }).code = "P1001";
        throw err;
      }
      return 11;
    },
    { retries: 5, baseDelayMs: 1, maxDelayMs: 2, sleep: async () => undefined },
  );
  assert.equal(recovered, 11);
  assert.equal(dbAttempts, 3);
  let cfAttempts = 0;
  await withRpcRetry(
    async () => {
      cfAttempts += 1;
      if (cfAttempts < 3) {
        const err = new Error("HTTP request failed.");
        (err as { status?: number }).status = 403;
        (err as { details?: string }).details = "Just a moment...";
        throw err;
      }
      return true;
    },
    { retries: 5, baseDelayMs: 1, maxDelayMs: 2, sleep: async () => undefined },
  );
  assert.equal(cfAttempts, 3);
  assert.equal(
    isRangeTooLarge({ message: "An unknown RPC error occurred.", details: "logs matched by query exceeds limit of 10000" }),
    true,
  );
  assert.match(
    formatRpcError({ message: "An unknown RPC error occurred.", details: "logs matched by query exceeds limit of 10000" }),
    /exceeds limit/,
  );
  await assert.rejects(() =>
    withRpcRetry(
      async () => {
        throw new Error("permanent failure");
      },
      { retries: 2, baseDelayMs: 1, sleep: async () => undefined },
    ),
  );
}

function testResumeIgnoresSlidingLookback() {
  const checkpoint = nextCheckpoint({ chainId: CHAIN, venueId: "uniswap-v4", startBlock: 90n, toBlock: 200n });
  const skipped = resumeFromCheckpoint(checkpoint, null, 10_000n);
  assert.equal(skipped, checkpoint.safeBlock + 1n);
  const noCp = resumeFromCheckpoint(undefined, null, 50n);
  assert.equal(noCp, 50n);
  const configured = resumeFromCheckpoint(checkpoint, 10_000n, 50n);
  assert.equal(configured, 10_000n);
}

function testRecentOrdering() {
  const parsed = parseMarketKey("4663:uniswap-v4:0xabc");
  assert.ok(parsed);
  assert.equal(parsed.venueId, "uniswap-v4");
  const key = marketKey(4663, "uniswap-v4", "0xABC");
  assert.equal(key, "4663:uniswap-v4:0xabc");
}

async function testRecentMarketCreatedBlockOrder() {
  const eng = engine();
  const older = await initMarket(eng, TOKEN_A, WETH_ADDRESS, {
    block: 100n,
    ts: new Date("2026-09-01T00:00:00.000Z"),
    tx: "0x10".padEnd(66, "0") as Hex,
  });
  const newer = await initMarket(eng, TOKEN_A, USDG_ADDRESS, {
    fee: 500,
    block: 250n,
    ts: new Date("2026-09-18T00:00:00.000Z"),
    tx: "0x11".padEnd(66, "0") as Hex,
    log: 3,
  });
  const ordered = orderMarketsNewestFirst(eng.store.listMarkets());
  assert.equal(ordered[0].id, newer.id);
  assert.equal(ordered[1].id, older.id);
  assert.ok(ordered[0].createdBlock > ordered[1].createdBlock);
}

function testSqrtPrice() {
  const one = quotePerBaseFromSqrt({ sqrtPriceX96: Q96, decimals0: 18, decimals1: 18, baseIsCurrency0: true });
  assert.equal(one, "1");
}

async function testUnknownPoolSwapSkipped() {
  const eng = engine();
  const result = await eng.ingestV4Swap(
    CHAIN,
    {
      poolId: "0x9999999999999999999999999999999999999999999999999999999999999999",
      sender: getAddress("0x4444444444444444444444444444444444444444"),
      amount0: -1n,
      amount1: 1n,
      sqrtPriceX96: Q96,
      liquidity: 1n,
      tick: 0,
      fee: 3000,
    },
    {
      timestamp: new Date(),
      txHash: "0xeee0000000000000000000000000000000000000000000000000000000000001",
      logIndex: 0,
      blockNumber: 1n,
    },
  );
  assert.equal(result, null);
  assert.equal(eng.stats.swapsUnknownPool, 1);
}

function testFitSqlDecimal() {
  assert.equal(fitSqlDecimal("1.25", 60, 30), "1.25");
  assert.equal(fitSqlDecimal("1e40", 60, 30), null);
  assert.equal(fitSqlDecimal("1e40", 78, 0), "1" + "0".repeat(40));
}

async function testIncompleteV2PairCreatedDoesNotCrash() {
  const eng = engine();
  await assert.rejects(
    () =>
      eng.ensureAsset({
        chainId: CHAIN,
        address: undefined as unknown as string,
        block: 1n,
        timestamp: new Date(),
        source: "test",
      }),
    /invalid discovery asset address/,
  );
  await assert.rejects(
    () =>
      eng.ensureAsset({
        chainId: CHAIN,
        address: "not-an-address",
        block: 1n,
        timestamp: new Date(),
        source: "test",
      }),
    /malformed discovery asset address/,
  );
  const zero = await eng.ensureAsset({
    chainId: CHAIN,
    address: "0x0000000000000000000000000000000000000000",
    block: 1n,
    timestamp: new Date(),
    source: "test",
  });
  assert.equal(zero.symbol, "ETH");
  assert.equal(eng.stats.skippedMalformedLogs, 2);
  assert.equal(eng.store.listMarkets().length, 0);
}

function testVenueParentsSurviveClearDirty() {
  const store = new MemoryDiscoveryStore();
  for (const row of seedVenueRecords(CHAIN)) store.upsertVenue(row);
  store.clearDirty();
  assert.equal(store.dirtyVenues.size, 0);
  const parents = marketVenueParents(store, [{ chainId: CHAIN, venueRowId: "4663:uniswap-v2" }]);
  assert.equal(parents.length, 1);
  assert.equal(parents[0]?.id, "4663:uniswap-v2");
  assert.equal(parents[0]?.protocol, "UNISWAP_V2");
  const fromSeed = marketVenueParents(new MemoryDiscoveryStore(), [{ chainId: CHAIN, venueRowId: "4663:uniswap-v4" }]);
  assert.equal(fromSeed[0]?.id, "4663:uniswap-v4");
  assert.deepEqual(marketVenueParents(store, [{ chainId: CHAIN, venueRowId: "4663:not-a-venue" }]), []);
}

async function main() {
  testMetadataSanitization();
  testQuoteIdentity();
  testEventRoundtrip();
  testSqrtPrice();
  testRecentOrdering();
  testResumeIgnoresSlidingLookback();
  await testPoolDiscoveryAndReplay();
  await testMalformedErc20DoesNotStopIndexer();
  await testMultiVenueIdentity();
  await testSameTokenMultipleQuotes();
  await testSwapAndOhlcv();
  await testCheckpointRestart();
  await testSearchAndGraphPassport();
  await testRpcRetry();
  testVenueParentsSurviveClearDirty();
  testFitSqlDecimal();
  await testUnknownPoolSwapSkipped();
  await testIncompleteV2PairCreatedDoesNotCrash();
  await testRecentMarketCreatedBlockOrder();
  console.log("validate-market-discovery: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
