/**
 * Offline DEXOMO V4 swap-indexing checks.
 * Imports production normalizers. Does not connect to a user database or send transactions.
 */
import { testV4Ingestion } from "./gate/v4-ingestion";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeEventLog,
  encodeAbiParameters,
  encodeEventTopics,
  keccak256,
  toBytes,
  type Hex,
} from "viem";
import { PoolManagerAbi } from "@/lib/abis";
import { rawToDecimal } from "@/lib/analytics/math";
import { serializeTrade, toJsonSafe } from "@/lib/api/serialize";
import { UNISWAP_V4_ROBINHOOD_4663 } from "@/lib/chain/uniswap";
import {
  attributeV4Trader,
  decodePoolManagerSwap,
  evaluateV4Swap,
  mapSwapDeltas,
  POOL_MANAGER_SWAP_EVENT,
  POOL_MANAGER_SWAP_SIGNATURE,
  rememberTrade,
  resolvePairFiPoolId,
  uniqueTradeKey,
  type V4SwapEvent,
} from "@/lib/indexer/v4-swap";
import { derivePoolId, reconstructPoolKey } from "@/lib/trading/v4/pool-key";
import { PAIRFI_LAUNCHED_TOKEN_DECIMALS } from "@/lib/trading/v4/constants";

const HOOK = "0x2222222222222222222222222222222222222222";
const LOCKER = "0x1111111111111111111111111111111111111111";
const ALICE = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BOB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const BASE_AS_0 = "0x1111111111111111111111111111111111111111";
const QUOTE_AS_1 = "0x2222222222222222222222222222222222222222";
const BASE_AS_1 = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const QUOTE_AS_0 = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const UNKNOWN_POOL = keccak256(toBytes("unrelated-uniswap-pool"));
const UR = UNISWAP_V4_ROBINHOOD_4663.universalRouter;
const POOL_MANAGER = UNISWAP_V4_ROBINHOOD_4663.poolManager;
const WETH = UNISWAP_V4_ROBINHOOD_4663.weth;

function sidecar(base: string, quote: string) {
  const sorted = base.toLowerCase() < quote.toLowerCase()
    ? { currency0: base, currency1: quote }
    : { currency0: quote, currency1: base };
  const poolId = derivePoolId({
    currency0: sorted.currency0 as `0x${string}`,
    currency1: sorted.currency1 as `0x${string}`,
    fee: 3000,
    tickSpacing: 60,
    hooks: HOOK as `0x${string}`,
  });
  return {
    poolId,
    hook: HOOK,
    locker: LOCKER,
    fee: 3000,
    tickSpacing: 60,
    currency0: sorted.currency0,
    currency1: sorted.currency1,
  };
}

function pairInput(pairId: string, base: string, quote: string, quoteDecimals: number) {
  return {
    pairId,
    baseToken: base,
    quoteAsset: quote,
    baseDecimals: PAIRFI_LAUNCHED_TOKEN_DECIMALS,
    quoteDecimals,
    v4: sidecar(base, quote),
  };
}

function encodeSwap(event: V4SwapEvent) {
  const topics = encodeEventTopics({
    abi: PoolManagerAbi,
    eventName: "Swap",
    args: { id: event.poolId, sender: event.sender },
  });
  const data = encodeAbiParameters(
    [
      { type: "int128" },
      { type: "int128" },
      { type: "uint160" },
      { type: "uint128" },
      { type: "int24" },
      { type: "uint24" },
    ],
    [event.amount0, event.amount1, 1n << 96n, 1n, 0, event.feePips],
  );
  return { topics: topics as [Hex, ...Hex[]], data };
}

function testSwapAbiAndTopic() {
  const topic = encodeEventTopics({ abi: [POOL_MANAGER_SWAP_EVENT], eventName: "Swap" })[0];
  assert.equal(keccak256(toBytes(POOL_MANAGER_SWAP_SIGNATURE)), topic);
  assert.equal(PoolManagerAbi[0].name, "Swap");
  assert.equal(PoolManagerAbi[0].inputs[0].type, "bytes32");
  assert.equal(PoolManagerAbi[0].inputs[0].indexed, true);
  assert.equal(PoolManagerAbi[0].inputs[1].type, "address");
  assert.equal(PoolManagerAbi[0].inputs[1].indexed, true);
  assert.equal(PoolManagerAbi[0].inputs[2].type, "int128");
  assert.equal(PoolManagerAbi[0].inputs[7].type, "uint24");
  assert.notEqual(POOL_MANAGER_SWAP_SIGNATURE, "Swap(address,address,int256,uint160,uint128,int24)");

  const v4 = sidecar(BASE_AS_0, QUOTE_AS_1);
  const encoded = encodeSwap({
    poolId: v4.poolId,
    sender: UR,
    amount0: 5n,
    amount1: -7n,
    feePips: 3000,
  });
  const decoded = decodePoolManagerSwap(encoded);
  assert.ok(decoded);
  assert.equal(decoded.poolId, v4.poolId.toLowerCase());
  assert.equal(decoded.sender.toLowerCase(), UR.toLowerCase());
  assert.equal(decoded.amount0, 5n);
  assert.equal(decoded.amount1, -7n);
  assert.equal(decoded.feePips, 3000);

  const v3Topics = encodeEventTopics({
    abi: [
      {
        type: "event",
        name: "Swap",
        inputs: [
          { name: "sender", type: "address", indexed: true },
          { name: "recipient", type: "address", indexed: true },
          { name: "amount0", type: "int256", indexed: false },
          { name: "amount1", type: "int256", indexed: false },
          { name: "sqrtPriceX96", type: "uint160", indexed: false },
          { name: "liquidity", type: "uint128", indexed: false },
          { name: "tick", type: "int24", indexed: false },
        ],
      },
    ],
    eventName: "Swap",
  });
  assert.notEqual(v3Topics[0], topic);
}

function testCurrencyMappingAndSides() {
  const buyBase0 = mapSwapDeltas({ amount0: 100n, amount1: -40n, baseIsCurrency0: true });
  assert.equal(buyBase0.ok, true);
  if (buyBase0.ok) {
    assert.equal(buyBase0.side, "BUY");
    assert.equal(buyBase0.baseAmount, 100n);
    assert.equal(buyBase0.quoteAmount, 40n);
    assert.equal(buyBase0.amountIn, 40n);
    assert.equal(buyBase0.amountOut, 100n);
  }

  const sellBase0 = mapSwapDeltas({ amount0: -90n, amount1: 30n, baseIsCurrency0: true });
  assert.equal(sellBase0.ok, true);
  if (sellBase0.ok) assert.equal(sellBase0.side, "SELL");

  const buyBase1 = mapSwapDeltas({ amount0: -40n, amount1: 100n, baseIsCurrency0: false });
  assert.equal(buyBase1.ok, true);
  if (buyBase1.ok) {
    assert.equal(buyBase1.side, "BUY");
    assert.equal(buyBase1.baseAmount, 100n);
    assert.equal(buyBase1.quoteAmount, 40n);
  }

  const sellBase1 = mapSwapDeltas({ amount0: 30n, amount1: -90n, baseIsCurrency0: false });
  assert.equal(sellBase1.ok, true);
  if (sellBase1.ok) assert.equal(sellBase1.side, "SELL");

  assert.equal(mapSwapDeltas({ amount0: 1n, amount1: 1n, baseIsCurrency0: true }).ok, false);
  assert.equal(mapSwapDeltas({ amount0: 0n, amount1: -1n, baseIsCurrency0: true }).ok, false);
}

function testEvaluateBuySellBothOrders() {
  const p0 = pairInput("pair-base0", BASE_AS_0, QUOTE_AS_1, 18);
  const buy0 = evaluateV4Swap({
    event: { poolId: p0.v4.poolId, sender: UR, amount0: 1_000n, amount1: -2_000n, feePips: 3000 },
    pair: p0,
    txFrom: ALICE,
  });
  assert.equal(buy0.status, "indexed");
  if (buy0.status === "indexed") {
    assert.equal(buy0.trade.side, "BUY");
    assert.equal(buy0.trade.venue, "V4");
    assert.equal(buy0.trade.wallet.toLowerCase(), ALICE);
    assert.equal(buy0.trade.baseIsCurrency0, true);
    assert.equal(buy0.trade.fee, 0n);
    assert.equal(buy0.trade.poolFeePips, 3000);
  }

  const sell0 = evaluateV4Swap({
    event: { poolId: p0.v4.poolId, sender: UR, amount0: -800n, amount1: 1_500n, feePips: 3000 },
    pair: p0,
    txFrom: ALICE,
  });
  assert.equal(sell0.status, "indexed");
  if (sell0.status === "indexed") assert.equal(sell0.trade.side, "SELL");

  const p1 = pairInput("pair-base1", BASE_AS_1, QUOTE_AS_0, 18);
  const routing = reconstructPoolKey({
    baseToken: BASE_AS_1,
    quoteToken: QUOTE_AS_0,
    baseDecimals: 18,
    quoteDecimals: 18,
    v4: p1.v4,
  });
  assert.equal(routing.ok, true);
  if (routing.ok) assert.equal(routing.poolKey.currency0.toLowerCase(), QUOTE_AS_0);

  const buy1 = evaluateV4Swap({
    event: { poolId: p1.v4.poolId, sender: UR, amount0: -2_000n, amount1: 1_000n, feePips: 3000 },
    pair: p1,
    txFrom: BOB,
  });
  assert.equal(buy1.status, "indexed");
  if (buy1.status === "indexed") {
    assert.equal(buy1.trade.side, "BUY");
    assert.equal(buy1.trade.baseIsCurrency0, false);
    assert.equal(buy1.trade.wallet.toLowerCase(), BOB);
  }

  const sell1 = evaluateV4Swap({
    event: { poolId: p1.v4.poolId, sender: UR, amount0: 1_500n, amount1: -800n, feePips: 3000 },
    pair: p1,
    txFrom: BOB,
  });
  assert.equal(sell1.status, "indexed");
  if (sell1.status === "indexed") assert.equal(sell1.trade.side, "SELL");
}

function testAttributionNeverUsesEventSender() {
  const attributed = attributeV4Trader({ txFrom: ALICE, eventSender: UR });
  assert.equal(attributed?.toLowerCase(), ALICE);
  assert.notEqual(attributed?.toLowerCase(), UR.toLowerCase());
  assert.equal(attributeV4Trader({ txFrom: UR, eventSender: UR }), null);
  assert.equal(attributeV4Trader({ txFrom: POOL_MANAGER, eventSender: ALICE }), null);
  assert.equal(attributeV4Trader({ txFrom: null, eventSender: ALICE }), null);
  assert.equal(attributeV4Trader({ txFrom: ALICE, eventSender: UR, extraInfra: [ALICE] }), null);

  const p0 = pairInput("pair-attr", BASE_AS_0, QUOTE_AS_1, 18);
  const asRouter = evaluateV4Swap({
    event: { poolId: p0.v4.poolId, sender: UR, amount0: 1n, amount1: -1n, feePips: 3000 },
    pair: p0,
    txFrom: UR,
  });
  assert.equal(asRouter.status, "ignored");
  if (asRouter.status === "ignored") assert.equal(asRouter.reason, "unattributed");

  const missing = evaluateV4Swap({
    event: { poolId: p0.v4.poolId, sender: UR, amount0: 1n, amount1: -1n, feePips: 3000 },
    pair: p0,
    txFrom: null,
  });
  assert.equal(missing.status, "ignored");
  if (missing.status === "ignored") assert.equal(missing.reason, "unattributed");
}

function testUnknownPoolAndIntegrity() {
  const membership = new Map<string, string>([[sidecar(BASE_AS_0, QUOTE_AS_1).poolId.toLowerCase(), "pair-1"]]);
  assert.equal(resolvePairFiPoolId(UNKNOWN_POOL, membership), null);
  assert.equal(evaluateV4Swap({
    event: { poolId: UNKNOWN_POOL, sender: UR, amount0: 1n, amount1: -1n, feePips: 3000 },
    pair: null,
    txFrom: ALICE,
  }).status, "ignored");

  const p0 = pairInput("pair-1", BASE_AS_0, QUOTE_AS_1, 18);
  const badKey = evaluateV4Swap({
    event: { poolId: p0.v4.poolId, sender: UR, amount0: 1n, amount1: -1n, feePips: 3000 },
    pair: { ...p0, v4: { ...p0.v4, fee: 500 } },
    txFrom: ALICE,
  });
  assert.equal(badKey.status, "ignored");
  if (badKey.status === "ignored") assert.equal(badKey.reason, "poolkey_integrity");
}

function testReplayIdempotencyAndMultiLog() {
  const seen = new Set<string>();
  const tx = "0xabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabca";
  assert.equal(rememberTrade(seen, tx, 4), true);
  assert.equal(rememberTrade(seen, tx, 4), false);
  assert.equal(rememberTrade(seen, tx, 5), true);
  assert.equal(seen.size, 2);
  assert.equal(uniqueTradeKey(tx, 4), `${tx}:4`);

  let volume = 0n;
  const apply = (logIndex: number, quote: bigint) => {
    if (!rememberTrade(seen, "0xdead", logIndex)) return false;
    volume += quote;
    return true;
  };
  const replaySeen = new Set<string>();
  const persist = (logIndex: number, quote: bigint) => {
    if (!rememberTrade(replaySeen, "0xfeed", logIndex)) return "duplicate";
    volume += quote;
    return "inserted";
  };
  volume = 0n;
  assert.equal(persist(9, 40n), "inserted");
  assert.equal(volume, 40n);
  assert.equal(persist(9, 40n), "duplicate");
  assert.equal(volume, 40n);
  assert.equal(apply.length, 2);
}

function testUsdgDecimalsAndWeth() {
  const p = pairInput("pair-usdg", BASE_AS_1, QUOTE_AS_0, 6);
  const buy = evaluateV4Swap({
    event: { poolId: p.v4.poolId, sender: UR, amount0: -1_000_000n, amount1: 2_000_000_000_000_000_000n, feePips: 3000 },
    pair: p,
    txFrom: ALICE,
  });
  assert.equal(buy.status, "indexed");
  if (buy.status === "indexed") {
    assert.equal(buy.trade.quoteAmount, 1_000_000n);
    assert.equal(rawToDecimal(buy.trade.quoteAmount, 6).toString(), "1");
    assert.notEqual(rawToDecimal(buy.trade.quoteAmount, 18).toString(), "1");
    assert.equal(buy.trade.baseAmount, 2_000_000_000_000_000_000n);
  }
  assert.equal(rawToDecimal(1_000_000_000_000_000n, 18).toString(), "0.001");
  assert.equal(WETH.toLowerCase(), "0x0bd7d308f8e1639fab988df18a8011f41eacad73");
}

function testVenueSerializationAndPortfolioShape() {
  const curve = serializeTrade({
    id: "c1",
    pairId: "pair",
    txHash: "0x1",
    logIndex: 1,
    blockNumber: 10n,
    timestamp: new Date("2026-01-01T00:00:00.000Z"),
    wallet: ALICE,
    side: "BUY",
    venue: "CURVE",
    amountIn: "100",
    amountOut: "200",
    fee: "3",
    priceQuote: "1.5",
    priceUsd: "2",
    valueUsd: "4",
  });
  const v2 = serializeTrade({ ...curve, id: "v2", venue: "AMM", fee: "0", logIndex: 2 });
  const v4 = serializeTrade({
    ...curve,
    id: "v4",
    venue: "V4",
    fee: "0",
    logIndex: 3,
    poolId: sidecar(BASE_AS_0, QUOTE_AS_1).poolId,
    poolFeePips: 3000,
  });
  const json = toJsonSafe({ trades: [curve, v2, v4] }) as { trades: Array<{ venue: string; poolId: string | null; blockNumber: string }> };
  assert.deepEqual(json.trades.map((t) => t.venue), ["CURVE", "AMM", "V4"]);
  assert.equal(json.trades[2].poolId?.startsWith("0x"), true);
  assert.equal(json.trades[2].poolId?.length, 66);
  assert.equal(json.trades[0].blockNumber, "10");
  assert.equal(json.trades[1].poolId, null);

  const history = [v4, curve, v2].sort((a, b) => b.logIndex - a.logIndex);
  assert.deepEqual(history.map((t) => t.venue), ["V4", "AMM", "CURVE"]);
}

function testNoAmmPoolDependencyAndFlagIndependence() {
  const src = readFileSync(join(process.cwd(), "indexer/handlers.ts"), "utf8");
  assert.match(src, /handleV4PoolManager/);
  assert.match(src, /evaluateV4Swap/);
  assert.match(src, /transactionFrom/);
  assert.doesNotMatch(src, /PAIRFI_ENABLE_V4_TRADING/);
  assert.doesNotMatch(src, /v4TradingEnabled/);
  const v4Block = src.slice(src.indexOf("async function handleV4PoolManager"), src.indexOf("async function handleTokenTransfer"));
  assert.doesNotMatch(v4Block, /ammPool/);
  assert.match(v4Block, /venue: "V4"/);

  const indexSrc = readFileSync(join(process.cwd(), "indexer/index.ts"), "utf8");
  assert.match(indexSrc, /import \{ ingestBlockRange \} from "\.\/ingest"/);
  assert.match(indexSrc, /await ingestBlockRange\(ctx, fromBlock, toBlock, addresses\.factory\)/);
  assert.doesNotMatch(indexSrc, /PAIRFI_ENABLE_V4_TRADING/);

  const p = pairInput("pair-null-amm", BASE_AS_0, QUOTE_AS_1, 18);
  const indexed = evaluateV4Swap({
    event: { poolId: p.v4.poolId, sender: UR, amount0: 10n, amount1: -4n, feePips: 500 },
    pair: p,
    txFrom: ALICE,
  });
  assert.equal(indexed.status, "indexed");
}

function testScopeAndDocs() {
  assert.equal(existsSync(join(process.cwd(), "contracts/deployments/4663.json")), false);
  const artifact = JSON.parse(readFileSync(join(process.cwd(), "contracts/deployments/46630.json"), "utf8")) as {
    uniswapKind: string;
  };
  assert.equal(artifact.uniswapKind, "TEST_MOCK_AMM");
  const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
  assert.match(schema, /enum TradeVenue \{\n  CURVE\n  AMM\n  V4\n\}/);
  assert.match(schema, /poolFeePips/);
  const docs = readFileSync(join(process.cwd(), "app/(public)/docs/page.tsx"), "utf8");
  assert.match(readFileSync(join(process.cwd(), "docs/indexer-v4-swaps.md"), "utf8"), /V4 SWAP INDEXING: IMPLEMENTED/);
  assert.doesNotMatch(docs, /does not yet route Uniswap V4/);
  assert.match(readFileSync(join(process.cwd(), "docs/indexer-v4-swaps.md"), "utf8"), /transaction\.from/);
}

function testDecodedEventRoundTrip() {
  const p = pairInput("pair-round", BASE_AS_0, QUOTE_AS_1, 18);
  const event: V4SwapEvent = {
    poolId: p.v4.poolId,
    sender: UR,
    amount0: -123456789012345678n,
    amount1: 987654321n,
    feePips: 3000,
  };
  const encoded = encodeSwap(event);
  const decoded = decodeEventLog({ abi: PoolManagerAbi, data: encoded.data, topics: encoded.topics });
  assert.equal(decoded.eventName, "Swap");
  assert.equal(decoded.args.amount0, event.amount0);
  assert.equal(decoded.args.amount1, event.amount1);
}

// Additive: the indexer refactor moved V4 log fetching into indexer/ingest.ts. These checks
// cover that path in addition to (not instead of) the existing index.ts and public-docs assertions.
function testIngestWiring() {
  const ingest = readFileSync(join(process.cwd(), "indexer/ingest.ts"), "utf8");
  assert.match(ingest, /import \{ fetchV4SwapLogs \} from "\.\/v4-logs"/);
  assert.match(ingest, /await fetchV4SwapLogs\(ctx, fromBlock, toBlock\)/);
  assert.match(ingest, /await handleLog\(ctx, log\)/);
  assert.doesNotMatch(ingest, /PAIRFI_ENABLE_V4_TRADING|ammPool/);
}

async function main() {
  await testV4Ingestion();
  testIngestWiring();
  testSwapAbiAndTopic();
  testCurrencyMappingAndSides();
  testEvaluateBuySellBothOrders();
  testAttributionNeverUsesEventSender();
  testUnknownPoolAndIntegrity();
  testReplayIdempotencyAndMultiLog();
  testUsdgDecimalsAndWeth();
  testVenueSerializationAndPortfolioShape();
  testNoAmmPoolDependencyAndFlagIndependence();
  testScopeAndDocs();
  testDecodedEventRoundTrip();
  console.log("validate:v4-swap-indexing: ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
