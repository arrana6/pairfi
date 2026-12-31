/**
 * Pair Passport tests. Deterministic. No hosted DB, no 4663 writes, no invented scores.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getAddress, type Hex } from "viem";
import { derivePoolId } from "@/lib/trading/v4/pool-key";
import { CLASSIFICATION, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { DiscoveryEngine, MemoryDiscoveryStore, type MetadataResolver } from "@/lib/discovery/engine";
import {
  SOURCE_VERIFICATION,
  UNAVAILABLE,
  PASSPORT_FUTURE_ENRICHMENT,
  buildMarketPassport,
  canonicalRobinhoodAsset,
  discoveryMarketHref,
  launchedByPairFi,
  passportText,
  percentChange,
  poolCopyKind,
  robinhoodExplorerUrl,
  robinhoodPoolExplorerUrl,
  sourceVerificationWording,
  uniqueTraderCount,
  venueClassificationLabel,
  chainLabel,
} from "@/lib/discovery/passport";
import { pairPassport } from "@/lib/discovery/view";
import { explorerUrl, ROBINHOOD_MAINNET_EXPLORER, ROBINHOOD_TESTNET_EXPLORER } from "@/lib/chain/config";

const ROOT = resolve(process.cwd());
const CHAIN = 4663;
const TOKEN_A = getAddress("0x1111111111111111111111111111111111111111");
const TOKEN_FAKE_WETH = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const HOOKS = "0x0000000000000000000000000000000000000000" as const;
const Q96 = 2n ** 96n;
const NOW = new Date("2026-09-18T12:00:00.000Z");

const meta: MetadataResolver = async (address) => {
  const a = address.toLowerCase();
  if (a === TOKEN_A.toLowerCase()) return { name: "Alpha", symbol: "ABC", decimals: 18, totalSupply: 10n ** 24n };
  if (a === TOKEN_FAKE_WETH.toLowerCase()) return { name: "Wrapped Ether", symbol: "WETH", decimals: 18, totalSupply: 10n ** 24n };
  if (a === USDG_ADDRESS.toLowerCase()) return { name: "GUSD", symbol: "USDG", decimals: 6, totalSupply: 10n ** 12n };
  if (a === WETH_ADDRESS.toLowerCase()) return { name: "Wrapped Ether", symbol: "WETH", decimals: 18, totalSupply: 10n ** 24n };
  return { name: "Unknown", symbol: "UNK", decimals: 18, totalSupply: 0n };
};

function engine(resolver: MetadataResolver = meta) {
  return new DiscoveryEngine(new MemoryDiscoveryStore(), resolver, () => NOW);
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

async function initV4(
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

function maps(eng: DiscoveryEngine) {
  return {
    assets: new Map(eng.store.listAssets().map((a) => [a.id, a])),
    venues: new Map(eng.store.listVenues().map((v) => [v.id, v])),
  };
}

function testVerificationWording() {
  assert.equal(sourceVerificationWording({ explorerSourceVerified: true }), SOURCE_VERIFICATION.VERIFIED);
  assert.equal(sourceVerificationWording({ explorerSourceVerified: false }), SOURCE_VERIFICATION.UNVERIFIED);
  assert.equal(sourceVerificationWording({ metadataStatus: "UNSAFE" }), SOURCE_VERIFICATION.UNVERIFIED);
  assert.equal(sourceVerificationWording({ metadataStatus: "RESOLVED" }), SOURCE_VERIFICATION.UNKNOWN);
  assert.equal(sourceVerificationWording({}), SOURCE_VERIFICATION.UNKNOWN);
}

function testVenueLabels() {
  assert.equal(venueClassificationLabel(CLASSIFICATION.PAIRFI_NATIVE), "DEXOMO");
  assert.equal(venueClassificationLabel(CLASSIFICATION.UNISWAP_V4), "Uniswap V4");
  assert.equal(venueClassificationLabel(CLASSIFICATION.OTHER_SUPPORTED_DEX, "Uniswap V2"), "Uniswap V2");
  assert.equal(launchedByPairFi(CLASSIFICATION.UNISWAP_V4), false);
  assert.equal(launchedByPairFi(CLASSIFICATION.OTHER_SUPPORTED_DEX), false);
  assert.equal(launchedByPairFi(CLASSIFICATION.PAIRFI_NATIVE), true);
}

function testCanonicalAddressBasedOnly() {
  assert.equal(canonicalRobinhoodAsset(WETH_ADDRESS)?.id, "WETH");
  assert.equal(canonicalRobinhoodAsset(USDG_ADDRESS)?.id, "USDG");
  assert.equal(canonicalRobinhoodAsset(TOKEN_FAKE_WETH), null);
  assert.equal(canonicalRobinhoodAsset("WETH"), null);
}

function testExplorerLinks() {
  const weth = robinhoodExplorerUrl("token", WETH_ADDRESS);
  assert.ok(weth?.startsWith("https://robinhoodchain.blockscout.com/token/"));
  assert.ok(weth?.toLowerCase().includes(WETH_ADDRESS.toLowerCase()));
  const poolIdHex = `0x${"ab".repeat(32)}`;
  assert.equal(poolCopyKind(poolIdHex, null), "bytes32");
  assert.equal(robinhoodPoolExplorerUrl(poolIdHex, null), null);
  const pair = getAddress("0x3333333333333333333333333333333333333333");
  assert.equal(poolCopyKind(pair.toLowerCase(), pair), "address");
  const v2 = robinhoodPoolExplorerUrl(pair.toLowerCase(), pair);
  assert.ok(v2?.startsWith("https://robinhoodchain.blockscout.com/address/"));
  assert.equal(chainLabel(4663), "Robinhood Chain Mainnet · 4663");
  assert.equal(chainLabel(46630), "Robinhood Chain Testnet · 46630");
  const mainnetTx = explorerUrl("tx", "0xabc", 4663);
  const testnetTx = explorerUrl("tx", "0xabc", 46630);
  assert.equal(mainnetTx, `${ROBINHOOD_MAINNET_EXPLORER}/tx/0xabc`);
  assert.equal(testnetTx, `${ROBINHOOD_TESTNET_EXPLORER}/tx/0xabc`);
  assert.notEqual(mainnetTx, testnetTx);
}

function testMalformedMetadataEscaping() {
  const cleaned = passportText('<script>alert(1)</script>Evil<img src=x onerror=alert(1)>');
  assert.equal(cleaned.includes("<"), false);
  assert.equal(cleaned.includes(">"), false);
  assert.equal(cleaned.toLowerCase().includes("script"), false);
  assert.ok(cleaned.includes("Evil") || cleaned.length > 0);
}

function testPercentChangeAndTraders() {
  assert.equal(percentChange("100", "110"), "10");
  assert.equal(percentChange("0", "1"), null);
  assert.equal(percentChange(null, "1"), null);
  assert.equal(uniqueTraderCount([]), 0);
  assert.equal(uniqueTraderCount([{ trader: null }, { trader: null }]), null);
  assert.equal(
    uniqueTraderCount([
      { trader: "0x4444444444444444444444444444444444444444" },
      { trader: "0x4444444444444444444444444444444444444444" },
      { trader: "0x5555555555555555555555555555555555555555" },
    ]),
    2,
  );
}

async function testUniswapV4Passport() {
  const eng = engine();
  const market = await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const { assets, venues } = maps(eng);
  const passport = buildMarketPassport({ market, assets, venues, now: NOW, candleCount: 0 });
  assert.equal(passport.identity.classification, CLASSIFICATION.UNISWAP_V4);
  assert.equal(passport.identity.classificationLabel, "Uniswap V4");
  assert.equal(passport.identity.launchedByPairFi, false);
  assert.equal(passport.identity.origin, "external-venue");
  assert.equal(passport.identity.pair.includes("ABC"), true);
  assert.equal(passport.identity.pair.includes("WETH"), true);
  assert.equal(passport.chain.name, "Robinhood Chain Mainnet");
  assert.equal(passport.chain.id, 4663);
  assert.equal(passport.identity.tokenContract.toLowerCase(), TOKEN_A.toLowerCase());
  assert.equal(passport.identity.quoteContract.toLowerCase(), WETH_ADDRESS.toLowerCase());
  assert.equal(passport.identity.poolIdentityKind, "poolId");
  assert.ok(passport.identity.createdBlock);
  assert.ok(passport.identity.ageSeconds >= 0);
  assert.equal(passport.pairFi, null);
  assert.ok(passport.statusIndicators.some((s) => s.id === "external_venue"));
  assert.equal(passport.statusIndicators.some((s) => s.id === "pairfi_native"), false);
  assert.ok(!("riskScore" in passport));
  assert.ok(!("safetyScore" in passport));
  assert.equal(passport.holders, null);
  assert.deepEqual([...passport.futureEnrichment], [...PASSPORT_FUTURE_ENRICHMENT]);
  assert.equal(passport.quote.canonical?.id, "WETH");
  assert.equal(passport.token.canonical, null);
  assert.equal(passport.token.sourceVerification, SOURCE_VERIFICATION.UNKNOWN);
  assert.equal(passport.explorer.pool, null);
  assert.equal(passport.explorer.poolCopyKind, "bytes32");
  assert.ok(passport.explorer.token);
}

async function testExternalVenuePassport() {
  const eng = engine();
  await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const pair = getAddress("0x3333333333333333333333333333333333333333");
  const v2 = await eng.ingestV2PairCreated(
    CHAIN,
    { token0: TOKEN_A, token1: WETH_ADDRESS, pair },
    {
      timestamp: new Date("2026-09-18T11:01:00.000Z"),
      txHash: "0xabc0000000000000000000000000000000000000000000000000000000000002",
      logIndex: 1,
      blockNumber: 101n,
    },
  );
  const { assets, venues } = maps(eng);
  const passport = buildMarketPassport({ market: v2, assets, venues, relatedMarkets: eng.store.listMarkets(), now: NOW });
  assert.equal(passport.identity.classification, CLASSIFICATION.OTHER_SUPPORTED_DEX);
  assert.equal(passport.identity.classificationLabel, "Uniswap V2");
  assert.equal(passport.identity.launchedByPairFi, false);
  assert.equal(passport.pairFi, null);
  assert.equal(passport.identity.poolAddress?.toLowerCase(), pair.toLowerCase());
  assert.equal(passport.explorer.poolCopyKind, "address");
  assert.ok(passport.explorer.pool?.includes("/address/"));
  assert.ok(passport.relatedMarkets.some((r) => r.classification === CLASSIFICATION.UNISWAP_V4));
  assert.ok(passport.relatedMarkets.every((r) => r.href.startsWith("/discovery/markets/")));
}

async function testPairFiNativePassport() {
  const eng = engine();
  const native = await eng.ingestPairFiNativeMarket({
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
  await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const { assets, venues } = maps(eng);
  const passport = buildMarketPassport({
    market: native,
    assets,
    venues,
    relatedMarkets: eng.store.listMarkets(),
    now: NOW,
    pairFi: {
      applicable: true,
      creator: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      pairId: native.poolId,
      role: "primary",
      bondingCurve: "0xcccccccccccccccccccccccccccccccccccccccc",
      bondingCurveProgress: "0.4",
      graduationTarget: "1000000000",
      graduationStatus: "ACTIVE_CURVE",
      creatorFeeBps: 100,
      protocolFeeBps: 50,
      postGradVenue: "Uniswap V4",
    },
  });
  assert.equal(passport.identity.classification, CLASSIFICATION.PAIRFI_NATIVE);
  assert.equal(passport.identity.classificationLabel, "DEXOMO");
  assert.equal(passport.identity.launchedByPairFi, true);
  assert.ok(passport.pairFi?.applicable);
  assert.equal(passport.pairFi?.creator, "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  assert.equal(passport.pairFi?.role, "primary");
  assert.equal(passport.pairFi?.postGradVenue, "Uniswap V4");
  assert.ok(passport.statusIndicators.some((s) => s.id === "pairfi_native"));
  assert.equal(passport.statusIndicators.some((s) => s.id === "external_venue"), false);
  const v4 = eng.store.listMarkets().find((m) => m.venueId === "uniswap-v4")!;
  const v4Passport = buildMarketPassport({ market: v4, assets, venues, relatedMarkets: eng.store.listMarkets(), now: NOW });
  assert.equal(v4Passport.pairFi, null);
  assert.ok(v4Passport.relatedMarkets.some((r) => r.classification === CLASSIFICATION.PAIRFI_NATIVE));
}

async function testVerifiedAndUnverifiedSource() {
  const eng = engine();
  const market = await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const { assets, venues } = maps(eng);
  const verified = buildMarketPassport({
    market,
    assets,
    venues,
    now: NOW,
    explorerSourceVerified: { [TOKEN_A.toLowerCase()]: true },
  });
  assert.equal(verified.token.sourceVerification, SOURCE_VERIFICATION.VERIFIED);
  assert.ok(verified.statusIndicators.some((s) => s.id === "source_verified"));
  const unverified = buildMarketPassport({
    market,
    assets,
    venues,
    now: NOW,
    explorerSourceVerified: { [TOKEN_A.toLowerCase()]: false },
  });
  assert.equal(unverified.token.sourceVerification, SOURCE_VERIFICATION.UNVERIFIED);
  assert.equal(unverified.statusIndicators.some((s) => s.id === "source_verified"), false);
}

async function testMissingLiquidityAndTrades() {
  const eng = engine();
  const market = await initV4(eng, TOKEN_A, USDG_ADDRESS);
  market.liquidity = null;
  market.liquidityUsd = null;
  market.tradeCount = 0;
  market.buyCount = 0;
  market.sellCount = 0;
  market.priceQuote = null;
  market.priceUsd = null;
  const { assets, venues } = maps(eng);
  const passport = buildMarketPassport({ market, assets, venues, now: NOW, candleCount: 0, uniqueTraders: 0 });
  assert.equal(passport.metrics.hasTrades, false);
  assert.equal(passport.metrics.chartAvailable, false);
  assert.equal(passport.metrics.unavailable.trades, UNAVAILABLE.NO_TRADES);
  assert.equal(passport.metrics.unavailable.liquidity, UNAVAILABLE.NO_LIQUIDITY);
  assert.equal(passport.metrics.unavailable.price, UNAVAILABLE.INSUFFICIENT);
  assert.equal(passport.metrics.unavailable.chart, UNAVAILABLE.NO_TRADES);
  assert.equal(passport.statusIndicators.some((s) => s.id === "liquidity_available"), false);
}

async function testRelatedMarketsSameAssetMultipleVenues() {
  const eng = engine();
  const v4 = await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const v2 = await eng.ingestV2PairCreated(
    CHAIN,
    { token0: TOKEN_A, token1: WETH_ADDRESS, pair: getAddress("0x3333333333333333333333333333333333333333") },
    {
      timestamp: new Date("2026-09-18T11:01:00.000Z"),
      txHash: "0xabc0000000000000000000000000000000000000000000000000000000000002",
      logIndex: 1,
      blockNumber: 101n,
    },
  );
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
  const { assets, venues } = maps(eng);
  const volumes = new Map([
    [v4.id, { usd: null, quote: "12.5", trades: 3 }],
    [v2.id, { usd: null, quote: "1", trades: 1 }],
  ]);
  const passport = buildMarketPassport({
    market: v4,
    assets,
    venues,
    relatedMarkets: eng.store.listMarkets(),
    volumes,
    now: NOW,
  });
  assert.ok(passport.relatedMarkets.length >= 2);
  const venuesFound = new Set(passport.relatedMarkets.map((r) => r.classification));
  assert.ok(venuesFound.has(CLASSIFICATION.OTHER_SUPPORTED_DEX));
  assert.ok(venuesFound.has(CLASSIFICATION.PAIRFI_NATIVE));
  assert.ok(passport.relatedMarkets.every((r) => r.pair.includes("/")));
  assert.ok(passport.relatedMarkets.some((r) => r.volume24hQuote === "1" || r.volume24hQuote === "12.5" || r.href.includes("uniswap-v2")));
  const href = discoveryMarketHref(v2.chainId, v2.venueId, v2.poolId);
  assert.ok(passport.relatedMarkets.some((r) => r.href === href));
}

async function testTradesUniqueAndChartFlag() {
  const eng = engine();
  const market = await initV4(eng, TOKEN_A, USDG_ADDRESS);
  const baseIs0 = TOKEN_A.toLowerCase() < USDG_ADDRESS.toLowerCase();
  await eng.ingestV4Swap(
    CHAIN,
    {
      poolId: market.poolId as Hex,
      sender: getAddress("0x4444444444444444444444444444444444444444"),
      amount0: baseIs0 ? 1_000_000_000_000_000_000n : -1_000_000n,
      amount1: baseIs0 ? -1_000_000n : 1_000_000_000_000_000_000n,
      sqrtPriceX96: Q96,
      liquidity: 10n ** 18n,
      tick: 0,
      fee: 3000,
    },
    {
      timestamp: new Date("2026-09-18T11:05:00.000Z"),
      txHash: "0xddd0000000000000000000000000000000000000000000000000000000000001",
      logIndex: 0,
      blockNumber: 110n,
      txFrom: getAddress("0x4444444444444444444444444444444444444444"),
    },
  );
  const updated = eng.store.getMarket(market.id)!;
  const { assets, venues } = maps(eng);
  const swaps = eng.store.listSwaps(updated.id);
  const withChart = buildMarketPassport({
    market: updated,
    assets,
    venues,
    swaps,
    candleCount: 4,
    price24hAgoQuote: "1",
    now: NOW,
  });
  assert.equal(withChart.metrics.hasTrades, true);
  assert.equal(withChart.metrics.chartAvailable, true);
  assert.equal(withChart.metrics.uniqueTraders, 1);
  assert.ok(updated.liquidity === "1000000000000000000" || withChart.statusIndicators.some((s) => s.id === "liquidity_available") || updated.liquidity != null);
  const noChart = buildMarketPassport({ market: updated, assets, venues, swaps, candleCount: 0, now: NOW });
  assert.equal(noChart.metrics.chartAvailable, false);
  assert.equal(noChart.metrics.unavailable.chart, UNAVAILABLE.NO_OHLCV);
}

async function testPoisonedMetadataDoesNotInjectHtml() {
  const eng = engine();
  const market = await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const asset = eng.store.getAsset(`${CHAIN}:${TOKEN_A.toLowerCase()}`)!;
  asset.name = '<img src=x onerror="alert(1)">Hacked';
  asset.symbol = "AB<script>C";
  const { assets, venues } = maps(eng);
  const passport = buildMarketPassport({ market, assets, venues, now: NOW });
  assert.equal(passport.token.name?.includes("<"), false);
  assert.equal(passport.token.symbol?.includes("<"), false);
  assert.equal(passport.identity.pair.includes("<"), false);
}

async function testAssetPassportStillHasNoScores() {
  const eng = engine();
  await initV4(eng, TOKEN_A, WETH_ADDRESS);
  const asset = eng.store.getAsset(`${CHAIN}:${TOKEN_A.toLowerCase()}`)!;
  const { assets, venues } = maps(eng);
  const passport = pairPassport({ asset, markets: eng.store.listMarkets(), assets, venues, now: NOW });
  assert.equal(passport.token.verificationLabel, SOURCE_VERIFICATION.UNKNOWN);
  assert.ok(!("riskScore" in passport));
  assert.ok(!("safetyScore" in passport));
}

function testMobileLayoutHierarchy() {
  const ui = readFileSync(resolve(ROOT, "components/discovery/pair-passport.tsx"), "utf8");
  const page = readFileSync(resolve(ROOT, "app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx"), "utf8");
  const passportPage = readFileSync(resolve(ROOT, "app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/passport/page.tsx"), "utf8");
  assert.match(ui, /Pair Passport unavailable until its data service is connected\./);
  assert.doesNotMatch(ui, /data-passport-|dangerouslySetInnerHTML|riskScore|safetyScore|trustScore/);
  assert.match(passportPage, /<h1>Pair Passport unavailable<\/h1>/);
  assert.match(passportPage, /The passport data service is not connected\./);
  assert.match(passportPage, /Back to market/);
  assert.doesNotMatch(passportPage, /PairPassport|useDiscoveryMarketPassport|View Pair Graph|data-passport-/);
  const hooks = readFileSync(resolve(ROOT, "hooks/use-api.ts"), "utf8");
  assert.match(hooks, /useDiscoveryMarketPassport = \([\s\S]*?null, \/\/ Capability unavailable until the exact-market backend is accepted\./);
  assert.doesNotMatch(hooks, /\/api\/discovery\/markets\/\$\{chainId\}\/\$\{venueId\}\/\$\{poolId\}\/passport/);
  const passportRoute = readFileSync(resolve(ROOT, "app/api/discovery/markets/[chainId]/[venueId]/[poolId]/passport/route.ts"), "utf8");
  const legacyPassportRoute = readFileSync(resolve(ROOT, "app/api/discovery/passport/[address]/route.ts"), "utf8");
  for (const route of [passportRoute, legacyPassportRoute]) {
    assert.match(route, /capabilityResponse\(\)/);
    assert.doesNotMatch(route, /getMarketPassport|buildMarketPassport/);
  }
  const workspace = readFileSync(resolve(ROOT, "components/terminal/market-workspace.tsx"), "utf8");
  assert.doesNotMatch(page, /PairPassport/);
  assert.doesNotMatch(page, /PAIR PASSPORT|Pair Passport/);
  assert.doesNotMatch(page, /Pair Graph/);
  // Wave 2: page is a thin MarketWorkspace shell; chart / trades / Discovery copy live in the workspace.
  assert.match(page, /MarketWorkspace/);
  assert.match(workspace, /MarketChartInvestigation/);
  assert.match(readFileSync(resolve(ROOT, "components/terminal/market-chart-investigation.tsx"), "utf8"), /DiscoveryMarketChart/);
  assert.match(workspace, /No trades yet/);
  assert.match(workspace, /MarketPaneTabs/);
  assert.doesNotMatch(workspace, /retained indexed history|Latest 25 indexed/);
  assert.doesNotMatch(page, /TradingPanel/);
  assert.doesNotMatch(workspace, /TradingPanel/);
  assert.match(workspace, /const chain = ref\.chainId/);
  assert.match(workspace, /ExplorerLink value=\{m\.base\.address\} kind="token" chainId=\{chain\}/);
  const header = readFileSync(resolve(ROOT, "components/site-header.tsx"), "utf8");
  assert.match(header, /Robinhood Chain · 4663 · Discovery only/);
  assert.match(header, /\{activeChain\.id\}/);
  const explorer = readFileSync(resolve(ROOT, "components/explorer-link.tsx"), "utf8");
  assert.match(explorer, /chainId\?: number/);
  assert.match(explorer, /explorerUrl\(kind, value, chainId\)/);
  const assetPage = readFileSync(resolve(ROOT, "app/(public)/discovery/assets/[address]/page.tsx"), "utf8");
  const assetWorkspace = readFileSync(resolve(ROOT, "components/terminal/discovery-asset-workspace.tsx"), "utf8");
  assert.match(`${assetPage}\n${assetWorkspace}`, /chainId=\{ROBINHOOD_CHAIN_ID\}/);
  assert.match(assetWorkspace, /ExplorerLink/);
}

function testDoesNotTouchGraphOrIndexer() {
  const passportMod = readFileSync(resolve(ROOT, "lib/discovery/passport.ts"), "utf8");
  assert.match(passportMod, /PASSPORT_FUTURE_ENRICHMENT/);
  assert.match(passportMod, /assertNoPassportScores/);
  const graphRoute = readFileSync(resolve(ROOT, "app/api/discovery/graph/[address]/route.ts"), "utf8");
  assert.match(graphRoute, /capabilityResponse\(\)/);
  assert.doesNotMatch(graphRoute, /getPairGraph/);
}

async function main() {
  testVerificationWording();
  testVenueLabels();
  testCanonicalAddressBasedOnly();
  testExplorerLinks();
  testMalformedMetadataEscaping();
  testPercentChangeAndTraders();
  testMobileLayoutHierarchy();
  testDoesNotTouchGraphOrIndexer();
  await testUniswapV4Passport();
  await testExternalVenuePassport();
  await testPairFiNativePassport();
  await testVerifiedAndUnverifiedSource();
  await testMissingLiquidityAndTrades();
  await testRelatedMarketsSameAssetMultipleVenues();
  await testTradesUniqueAndChartFlag();
  await testPoisonedMetadataDoesNotInjectHtml();
  await testAssetPassportStillHasNoScores();
  console.log("validate-pair-passport: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
