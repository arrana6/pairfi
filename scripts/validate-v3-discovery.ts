/**
 * Offline Uniswap V3 discovery adapter checks. Fixture logs only.
 * No database, no RPC, and no live indexer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeAbiParameters, encodeEventTopics, getAddress, type Hex } from "viem";
import { CLASSIFICATION, ROBINHOOD_V3_FACTORY_DOCUMENTED, ROBINHOOD_V3_VENUE, WETH_ADDRESS } from "@/lib/discovery/constants";
import { DiscoveryEngine, MemoryDiscoveryStore, type MetadataResolver } from "@/lib/discovery/engine";
import {
  decodeV2PairCreated,
  decodeV3PoolCreated,
  decodeV3Swap,
  decodeV4Initialize,
  V2_PAIR_CREATED_EVENT,
  V2_SWAP_EVENT,
  V3_POOL_CREATED_EVENT,
  V3_SWAP_EVENT,
  V4_INITIALIZE_EVENT,
} from "@/lib/discovery/events";
import { discoveryMarketHref, venueChipLabel } from "@/lib/discovery/graph-model";
import { marketKey, swapId } from "@/lib/discovery/identity";
import { feeLabel } from "@/lib/discovery/terminal";
import { swapCreateData } from "@/lib/discovery/receipts";
import { V3_DISCOVERY_REGISTRATION, documentedButDisabledVenues, venueSpecs } from "@/lib/discovery/venues";
import { homeCatalogQuery } from "@/lib/home/catalog-query";
import { discoveryPoolAddressLength, isDiscoveryScreenerVenue, parseHomeVenue, wantPairFi } from "@/lib/home/ranking";
import { parseMarketKey } from "@/lib/terminal/market-ref";

const CHAIN = 4663;
const TOKEN_A = getAddress("0x1111111111111111111111111111111111111111");
const TOKEN_B = getAddress("0x2222222222222222222222222222222222222222");
const POOL = getAddress("0x3333333333333333333333333333333333333333");
const SENDER = getAddress("0x4444444444444444444444444444444444444444");
const RECIPIENT = getAddress("0x5555555555555555555555555555555555555555");
const HOOKS = "0x0000000000000000000000000000000000000000" as const;
const Q96 = 2n ** 96n;
const TX = "0xabc00000000000000000000000000000000000000000000000000000000000aa" as Hex;
const WHEN = new Date("2026-09-18T12:00:00.000Z");

const meta: MetadataResolver = async (address) => {
  const key = address.toLowerCase();
  if (key === WETH_ADDRESS.toLowerCase()) return { name: "Wrapped Ether", symbol: "WETH", decimals: 18, totalSupply: 10n ** 24n };
  if (key === TOKEN_A.toLowerCase()) return { name: "Alpha", symbol: "ABC", decimals: 18, totalSupply: 10n ** 24n };
  return { name: "Beta", symbol: "XYZ", decimals: 18, totalSupply: 10n ** 24n };
};

function engine() {
  return new DiscoveryEngine(new MemoryDiscoveryStore(), meta, () => WHEN);
}

function sqlText(query: { strings: readonly string[]; values: readonly unknown[] }) {
  return `${query.strings.join(" ")}\n${query.values.map((value) => String(value)).join(" ")}`;
}

function poolCreatedLog() {
  const topics = encodeEventTopics({
    abi: [V3_POOL_CREATED_EVENT],
    eventName: "PoolCreated",
    args: { token0: WETH_ADDRESS, token1: TOKEN_A, fee: 3000 },
  });
  const data = encodeAbiParameters([{ type: "int24" }, { type: "address" }], [60, POOL]);
  return { data, topics: topics as [Hex, ...Hex[]] };
}

function swapLog(amount0 = 5000n, amount1 = -2500n) {
  const topics = encodeEventTopics({
    abi: [V3_SWAP_EVENT],
    eventName: "Swap",
    args: { sender: SENDER, recipient: RECIPIENT },
  });
  const data = encodeAbiParameters(
    [{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }],
    [amount0, amount1, Q96, 12345678901234567890n, -120],
  );
  return { data, topics: topics as [Hex, ...Hex[]] };
}

function testPoolCreatedDecoding() {
  const decoded = decodeV3PoolCreated(poolCreatedLog());
  assert.ok(decoded);
  assert.equal(decoded.token0.toLowerCase(), WETH_ADDRESS.toLowerCase());
  assert.equal(decoded.token1.toLowerCase(), TOKEN_A.toLowerCase());
  assert.equal(decoded.fee, 3000);
  assert.equal(decoded.tickSpacing, 60);
  assert.equal(decoded.pool.toLowerCase(), POOL.toLowerCase());
  const wrong = swapLog();
  assert.equal(decodeV3PoolCreated(wrong), null);
}

function testSwapDecoding() {
  const decoded = decodeV3Swap(swapLog());
  assert.ok(decoded);
  assert.equal(decoded.sender.toLowerCase(), SENDER.toLowerCase());
  assert.equal(decoded.recipient.toLowerCase(), RECIPIENT.toLowerCase());
  assert.equal(decoded.amount0, 5000n);
  assert.equal(decoded.amount1, -2500n);
  assert.equal(typeof decoded.amount0, "bigint");
  assert.equal(decoded.sqrtPriceX96, Q96);
  assert.equal(decoded.liquidity, 12345678901234567890n);
  assert.equal(decoded.tick, -120);
  const topics = encodeEventTopics({
    abi: [V2_SWAP_EVENT],
    eventName: "Swap",
    args: { sender: SENDER, to: RECIPIENT },
  });
  assert.equal(decodeV3Swap({ data: swapLog().data, topics: topics as [Hex, ...Hex[]] }), null);
}

function testFactoryAndChain() {
  assert.equal(ROBINHOOD_V3_VENUE.factory, ROBINHOOD_V3_FACTORY_DOCUMENTED);
  assert.equal(ROBINHOOD_V3_VENUE.factory, getAddress("0x1f7d7550B1b028f7571E69A784071F0205FD2EfA"));
  assert.equal(ROBINHOOD_V3_VENUE.chainId, 4663);
  const spec = venueSpecs(4663).find((venue) => venue.venueId === "uniswap-v3");
  assert.ok(spec);
  assert.equal(spec.enabled, true);
  assert.equal(spec.factory, ROBINHOOD_V3_FACTORY_DOCUMENTED);
  assert.equal(venueSpecs(1).length, 0);
  assert.equal(venueSpecs(46630).length, 0);
  assert.equal(documentedButDisabledVenues().some((venue) => venue.venueId === "uniswap-v3"), false);
  assert.equal(V3_DISCOVERY_REGISTRATION.enabledInPoller, false);
  assert.equal(V3_DISCOVERY_REGISTRATION.checkpointId, "4663:uniswap-v3");
  assert.equal(V3_DISCOVERY_REGISTRATION.chainId, 4663);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  // Product policy: live indexing is V2/V4 only. V3 remains offline-adapter + UI-filter capable.
  assert.match(indexer, /const venues: LiveVenueId\[\] = \["uniswap-v4", "uniswap-v2"\]/);
  assert.equal(indexer.includes("uniswap-v3"), false);
}

async function testMarketSwapAndIdentity() {
  const eng = engine();
  const createdLog = poolCreatedLog();
  const decodedPool = decodeV3PoolCreated(createdLog);
  assert.ok(decodedPool);
  const ignored = await eng.ingestV3PoolCreated(1, decodedPool, {
    timestamp: WHEN,
    txHash: TX,
    logIndex: 1,
    blockNumber: 50n,
  });
  assert.equal(ignored, null);
  assert.equal(eng.store.listMarkets().length, 0);

  const decodedSwap = decodeV3Swap(swapLog());
  assert.ok(decodedSwap);
  assert.equal(eng.ingestV3Swap(CHAIN, POOL, decodedSwap, {
    timestamp: WHEN,
    txHash: TX,
    logIndex: 4,
    blockNumber: 120n,
  }), null);
  assert.equal(eng.stats.swapsUnknownPool, 1);

  const market = await eng.ingestV3PoolCreated(CHAIN, decodedPool, {
    timestamp: WHEN,
    txHash: TX,
    logIndex: 1,
    blockNumber: 100n,
  });
  assert.ok(market);
  const key = marketKey(CHAIN, "uniswap-v3", POOL);
  assert.equal(market.marketKey, key);
  assert.equal(market.id, "4663:uniswap-v3:0x3333333333333333333333333333333333333333");
  assert.equal(market.venueId, "uniswap-v3");
  assert.equal(market.poolId, POOL.toLowerCase());
  assert.equal(market.poolAddress, POOL);
  assert.equal(market.feeTier, 3000);
  assert.equal(market.tickSpacing, 60);
  assert.equal(market.hooks, null);
  assert.equal(market.liquidityUsd, null);
  assert.equal(market.classification, CLASSIFICATION.OTHER_SUPPORTED_DEX);
  assert.equal(eng.store.getVenue(market.venueRowId)?.factory, ROBINHOOD_V3_FACTORY_DOCUMENTED);

  const swap = eng.ingestV3Swap(CHAIN, POOL, decodedSwap, {
    timestamp: WHEN,
    txHash: TX,
    logIndex: 4,
    blockNumber: 120n,
  });
  assert.ok(swap);
  assert.equal(swap.id, swapId(CHAIN, TX, 4));
  assert.equal(swap.txHash, TX);
  assert.equal(swap.logIndex, 4);
  assert.equal(swap.blockNumber, 120n);
  assert.equal(swap.timestamp.toISOString(), WHEN.toISOString());
  assert.equal(swap.sender, SENDER.toLowerCase());
  assert.equal(swap.trader, RECIPIENT.toLowerCase());
  assert.equal(swap.amount0, "-5000");
  assert.equal(swap.amount1, "2500");
  assert.equal(swap.side, "BUY");
  assert.equal(swap.sqrtPriceX96, Q96.toString());
  assert.equal(swap.liquidity, "12345678901234567890");
  const persisted = swapCreateData(swap);
  assert.equal(persisted.chainId, 4663);
  assert.equal(persisted.id, swap.id);
  assert.equal(persisted.amount0.toFixed(0), "-5000");
  assert.equal(persisted.amount1.toFixed(0), "2500");
  assert.equal(persisted.sqrtPriceX96, swap.sqrtPriceX96);
  assert.equal(persisted.liquidity, swap.liquidity);
  assert.equal(persisted.sender, swap.sender);
  assert.equal(persisted.trader, swap.trader);
  const updated = eng.store.getMarket(key);
  assert.equal(updated?.tick, -120);
  assert.equal(updated?.liquidity, "12345678901234567890");
  assert.equal(updated?.liquidityUsd, null);
  assert.equal(updated?.tradeCount, 1);
  const snapshot = eng.store.listSnapshots(key)[0];
  assert.equal(snapshot?.reserveBase, null);
  assert.equal(snapshot?.reserveQuote, null);
  assert.equal(snapshot?.liquidityUsd, null);
  assert.equal(snapshot?.source, "swap");

  const again = eng.ingestV3Swap(CHAIN, POOL, decodedSwap, {
    timestamp: WHEN,
    txHash: TX,
    logIndex: 4,
    blockNumber: 120n,
  });
  assert.equal(again?.id, swap.id);
  assert.equal(eng.stats.swapsDuplicate, 1);
  assert.equal(eng.store.getMarket(key)?.tradeCount, 1);
  assert.equal(eng.store.listSwaps(key).length, 1);

  const parsed = parseMarketKey(key);
  assert.ok(parsed);
  assert.equal(parsed.marketKey, key);
  assert.equal(parsed.venueId, "uniswap-v3");
  assert.equal(parsed.chainId, 4663);
  const v2 = parseMarketKey(`4663:uniswap-v2:${POOL.toLowerCase()}`);
  const v4 = parseMarketKey(`4663:uniswap-v4:0x${"ab".repeat(32)}`);
  assert.ok(v2);
  assert.ok(v4);
  assert.equal(parseMarketKey(`4663:uniswap-v3:0x${"ab".repeat(31)}`), null);
  assert.equal(parseMarketKey("not-a-key"), null);
  assert.equal(discoveryMarketHref(4663, "uniswap-v3", POOL.toLowerCase()), `/discovery/markets/4663/uniswap-v3/${POOL.toLowerCase()}`);
  assert.equal(feeLabel(3000, "uniswap-v3"), "0.3%");
  assert.equal(feeLabel(30, "uniswap-v2"), "0.3%");
  assert.equal(venueChipLabel({ venueId: "uniswap-v3" }), "Uniswap V3");
}

async function testExistingVenuesStillDecode() {
  const eng = engine();
  const pairTopics = encodeEventTopics({
    abi: [V2_PAIR_CREATED_EVENT],
    eventName: "PairCreated",
    args: { token0: TOKEN_A, token1: TOKEN_B },
  });
  const pairData = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [POOL, 1n]);
  const created = decodeV2PairCreated({ data: pairData, topics: pairTopics as [Hex, ...Hex[]] });
  assert.ok(created);
  const v2 = await eng.ingestV2PairCreated(CHAIN, created, { timestamp: WHEN, txHash: TX, logIndex: 0, blockNumber: 90n });
  assert.equal(v2.marketKey, marketKey(CHAIN, "uniswap-v2", POOL));

  const id = `0x${"cd".repeat(32)}` as Hex;
  const initTopics = encodeEventTopics({
    abi: [V4_INITIALIZE_EVENT],
    eventName: "Initialize",
    args: { id, currency0: TOKEN_A, currency1: TOKEN_B },
  });
  const initData = encodeAbiParameters(
    [{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }],
    [3000, 60, HOOKS, Q96, 0],
  );
  const initialized = decodeV4Initialize({ data: initData, topics: initTopics as [Hex, ...Hex[]] });
  assert.ok(initialized);
  const v4 = await eng.ingestV4Initialize(CHAIN, initialized, { timestamp: WHEN, txHash: TX, logIndex: 2, blockNumber: 91n });
  assert.equal(v4.venueId, "uniswap-v4");
  assert.equal(v4.marketKey, marketKey(CHAIN, "uniswap-v4", id));
  assert.equal(venueSpecs(4663).some((venue) => venue.venueId === "uniswap-v2" && venue.enabled), true);
  assert.equal(venueSpecs(4663).some((venue) => venue.venueId === "uniswap-v4" && venue.enabled), true);
}

function testScreener() {
  assert.equal(parseHomeVenue("uniswap-v3"), "uniswap-v3");
  assert.equal(parseHomeVenue("nope"), "all");
  assert.equal(wantPairFi("all", "uniswap-v3"), false);
  assert.equal(wantPairFi("new", "uniswap-v2"), false);
  assert.equal(wantPairFi("all", "all"), true);
  assert.equal(isDiscoveryScreenerVenue("uniswap-v3"), true);
  assert.equal(isDiscoveryScreenerVenue("all"), false);
  assert.equal(discoveryPoolAddressLength("uniswap-v3"), 42);
  assert.equal(discoveryPoolAddressLength("uniswap-v2"), 42);
  assert.equal(discoveryPoolAddressLength("uniswap-v4"), 66);
  const filtered = sqlText(homeCatalogQuery({
    board: "all",
    venue: "uniswap-v3",
    offset: 0,
    limit: 25,
    native: false,
    discovery: true,
    chainId: 4663,
    usdQuote: WETH_ADDRESS,
    now: WHEN,
  }));
  assert.match(filtered, /uniswap-v3/);
  const open = sqlText(homeCatalogQuery({
    board: "new",
    venue: "all",
    offset: 0,
    limit: 25,
    native: true,
    discovery: true,
    chainId: 4663,
    usdQuote: WETH_ADDRESS,
    now: WHEN,
  }));
  assert.equal(open.includes("uniswap-v3"), false);
  const model = readFileSync(new URL("../components/terminal/market-screener-model.ts", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../components/terminal/market-workspace.tsx", import.meta.url), "utf8");
  const markets = readFileSync(new URL("../lib/home/markets.ts", import.meta.url), "utf8");
  assert.match(model, /Uniswap V3/);
  assert.match(model, /uniswap-v3/);
  assert.match(workspace, /venueId === "uniswap-v3"/);
  assert.match(workspace, /Tick spacing/);
  assert.match(markets, /uniswap-v3/);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  // Product policy: live indexing is V2/V4 only. V3 remains offline-adapter + UI-filter capable.
  assert.match(indexer, /const venues: LiveVenueId\[\] = \["uniswap-v4", "uniswap-v2"\]/);
  assert.equal(indexer.includes("uniswap-v3"), false);
}

async function main() {
  testPoolCreatedDecoding();
  testSwapDecoding();
  testFactoryAndChain();
  await testMarketSwapAndIdentity();
  await testExistingVenuesStillDecode();
  testScreener();
  console.log("validate-v3-discovery: PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
