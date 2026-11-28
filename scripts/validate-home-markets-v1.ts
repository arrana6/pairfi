/**
 * PairFi V1 home market explorer tests. Deterministic. No hosted DB. No 4663 writes.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { homeTrendingScore, parseHomeBoard, parseHomeVenue, clampHomeLimit } from "@/lib/home/ranking";
import { isWindowAnchor, percentChange, WINDOW_ANCHOR_LOOKBACK_MS, WINDOW_ANCHOR_MS } from "@/lib/home/change";
import {
  historyCheckpointVenueId,
  historyResumeFrom,
  provenVenueStartBlock,
  V2_FACTORY_START,
  V4_POOL_MANAGER_START,
} from "@/lib/discovery/start-blocks";
import { venueChipLabel } from "@/lib/discovery/graph-model";
import { searchDiscovery } from "@/lib/discovery/view";
import { assetId, marketKey, venueRowId } from "@/lib/discovery/identity";
import { CLASSIFICATION } from "@/lib/discovery/constants";

const ROOT = resolve(process.cwd());

function read(rel: string) {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

function testStartBlocksProven() {
  assert.equal(V4_POOL_MANAGER_START.startBlock, 9070n);
  assert.equal(V2_FACTORY_START.startBlock, 8928n);
  assert.match(V4_POOL_MANAGER_START.txHash, /^0x4fb28d/);
  assert.match(V2_FACTORY_START.txHash, /^0x2fc08b/);
  assert.equal(provenVenueStartBlock("uniswap-v4"), 9070n);
  assert.equal(provenVenueStartBlock("uniswap-v2"), 8928n);
  assert.equal(historyCheckpointVenueId("uniswap-v4"), "uniswap-v4-history");
  assert.equal(historyCheckpointVenueId("uniswap-v2"), "uniswap-v2-history");
}

function testHistoryDoesNotCollideWithLive() {
  const cp = {
    id: "4663:uniswap-v4-history",
    chainId: 4663,
    venueId: "uniswap-v4-history",
    lastBlock: 12_000n,
    safeBlock: 11_992n,
    startBlock: 9070n,
  };
  assert.equal(historyResumeFrom(cp, 9070n), 12_001n);
  assert.equal(historyResumeFrom(undefined, 9070n), 9070n);
  const live = read("indexer/discovery/index.ts");
  const backfill = read("indexer/discovery/backfill.ts");
  assert.match(live, /pnpm discovery:indexer|discovery indexer/);
  assert.doesNotMatch(live, /uniswap-v4-history/);
  assert.match(backfill, /uniswap-v4-history|historyCheckpoint/);
  assert.match(read("package.json"), /discovery:backfill/);
  assert.match(read("package.json"), /discovery:indexer/);
}

function testPairFiFirstAndTrending() {
  assert.equal(parseHomeBoard("trending"), "trending");
  assert.equal(parseHomeBoard("nope"), "all");
  assert.equal(parseHomeVenue("uniswap-v4"), "uniswap-v4");
  assert.equal(clampHomeLimit(999), 50);
  const quietPairFi = homeTrendingScore({ volume24hUsd: "0", trades24h: 0, lastTradeAt: null });
  const activeExternal = homeTrendingScore({
    volume24hUsd: "5000",
    trades24h: 40,
    lastTradeAt: new Date().toISOString(),
  });
  assert.ok(activeExternal > quietPairFi);
  assert.equal(percentChange("2", "3"), "50");
  assert.equal(percentChange(null, "3"), null);
}

function testVenueChips() {
  assert.equal(venueChipLabel({ classification: "PAIRFI_NATIVE" }), "PairFi");
  assert.equal(venueChipLabel({ venueId: "uniswap-v4" }), "Uniswap V4");
  assert.equal(venueChipLabel({ venueId: "uniswap-v2" }), "Uniswap V2");
}

function testPublicV1Surfaces() {
  const home = read("components/home-view.tsx");
  // Terminal-first homepage (5d68309 / eaab182): board + agents on /, not a CTA to leave home.
  assert.match(home, /TerminalBoard/);
  assert.match(home, /TerminalAgents/);
  assert.match(read("app/(public)/markets/page.tsx"), /href: "\/launch"/);
  assert.doesNotMatch(home, /<DiscoveryNav|<PairExamples|useMarkets/);
  const markets = read("components/home-markets.tsx");
  assert.match(markets, /PAIRFI MARKETS/);
  assert.doesNotMatch(markets, /Live Robinhood Markets|uniswap-v4/);
  assert.doesNotMatch(markets, /placeholder=\"Search/);
  assert.match(markets, /PairFi-native/);
  const header = read("components/site-header.tsx");
  assert.match(header, /TERMINAL_HOME_HREF/);
  assert.match(header, /GlobalSearch/);
  const token = read("app/(public)/tokens/[address]/page.tsx");
  const asset = read("app/(public)/assets/[address]/page.tsx");
  const market = read("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx");
  const workspace = read("components/terminal/market-workspace.tsx");
  assert.doesNotMatch(asset, /Pair Graph/);
  // Thin Next page composes MarketWorkspace; command center + Discovery-only copy live in the workspace.
  assert.match(market, /MarketWorkspace/);
  assert.match(workspace, /MarketCommandCenter/);
  assert.match(token, /MarketCommandCenter/);
  assert.match(workspace, /Robinhood Chain \{DISCOVERY_CHAIN_ID\}/);
  assert.doesNotMatch(market, /<TradingPanel/);
  assert.doesNotMatch(workspace, /<TradingPanel/);
  assert.match(read("components/pair-hero.tsx"), /PairFi Native/);
  assert.equal(existsSync(resolve(ROOT, "components/discovery/pair-passport.tsx")), true);
  assert.equal(existsSync(resolve(ROOT, "app/(public)/discovery/assets/[address]/graph/page.tsx")), true);
  assert.equal(existsSync(resolve(ROOT, "lib/discovery/passport.ts")), true);
}

function testPairNameSearch() {
  const base = {
    id: assetId(4663, "0x1111111111111111111111111111111111111111"),
    chainId: 4663,
    address: "0x1111111111111111111111111111111111111111",
    normalizedAddress: "0x1111111111111111111111111111111111111111",
    name: "Ohm",
    symbol: "oh",
    decimals: 18,
    totalSupply: null,
    firstSeenBlock: 1n,
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    source: "test",
    metadataStatus: "RESOLVED",
    metadataError: null,
  };
  const quote = {
    ...base,
    id: assetId(4663, "0x2222222222222222222222222222222222222222"),
    address: "0x2222222222222222222222222222222222222222",
    normalizedAddress: "0x2222222222222222222222222222222222222222",
    name: "Wrapped Ether",
    symbol: "WETH",
  };
  const extra = {
    ...base,
    id: assetId(4663, "0x3333333333333333333333333333333333333333"),
    address: "0x3333333333333333333333333333333333333333",
    normalizedAddress: "0x3333333333333333333333333333333333333333",
    name: "Other",
    symbol: "OTHER",
  };
  const venue = venueRowId(4663, "uniswap-v2");
  const hit = {
    id: `${4663}:uniswap-v2:0xabc`,
    chainId: 4663,
    marketKey: marketKey(4663, "uniswap-v2", "0xabc"),
    venueRowId: venue,
    venueId: "uniswap-v2",
    poolId: "0xabc",
    poolAddress: "0xabc",
    baseAssetId: base.id,
    quoteAssetId: quote.id,
    currency0: base.address,
    currency1: quote.address,
    feeTier: 30,
    hooks: null,
    tickSpacing: null,
    createdBlock: 1n,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    discoveredAt: new Date("2026-01-01T00:00:00.000Z"),
    status: "ACTIVE",
    classification: CLASSIFICATION.OTHER_SUPPORTED_DEX,
    sqrtPriceX96: null,
    tick: null,
    liquidity: null,
    priceQuote: "1",
    priceUsd: null,
    liquidityUsd: null,
    tradeCount: 0,
    buyCount: 0,
    sellCount: 0,
    lastSwapAt: null,
    lastSwapBlock: null,
    createdTxHash: null,
    createdLogIndex: null,
  };
  const miss = { ...hit, id: "miss", marketKey: "miss", baseAssetId: extra.id, quoteAssetId: quote.id };
  const found = searchDiscovery({ q: "oh/WETH", assets: [base, quote, extra] as never, markets: [hit, miss] as never });
  assert.equal(found.markets.length, 1);
  assert.equal(found.markets[0]?.poolId, "0xabc");
}

function testSearchAndRouting() {
  const search = read("lib/home/search.ts");
  assert.match(search, /Highest Liquidity|primary/);
  assert.match(search, /mergeDiscoverySearch/);
  const global = read("components/global-search.tsx");
  assert.match(global, /m\.poolCount/);
  assert.match(global, /Section title="Pools"/);
  const svc = read("lib/data/service.ts");
  assert.match(svc, /mergeDiscoverySearch/);
  assert.match(svc, /discoveredMarkets/);
}

function testWindowAnchorIsNotAStalePrint() {
  const now = 1_700_000_000_000;
  const opened = now - WINDOW_ANCHOR_MS;
  assert.equal(isWindowAnchor(opened, now), true);
  assert.equal(isWindowAnchor(opened - WINDOW_ANCHOR_LOOKBACK_MS, now), true);
  assert.equal(isWindowAnchor(opened - WINDOW_ANCHOR_LOOKBACK_MS - 1, now), false);
  assert.equal(isWindowAnchor(opened + 1, now), false);
  assert.equal(isWindowAnchor(null, now), false);
  const queries = read("lib/discovery/queries-local.ts");
  assert.match(queries, /isWindowAnchor\(priceAnchor\.timestamp\.getTime\(\), now\.getTime\(\)\)/);
  assert.match(queries, /price24hAgoQuote: priceAnchor && isWindowAnchor/);
  const screener = read("components/terminal/market-screener.tsx");
  assert.match(screener, /className="pf-screener"/);
  assert.match(screener, /width: "9rem"/);
  assert.match(read("app/(public)/discovery/page.tsx"), /limit: "20"/);
  assert.match(read("hooks/use-api.ts"), /refetchInterval: 45_000, retry: false/);
  assert.match(read("hooks/use-api.ts"), /discovery-status[\s\S]{0,120}retry: false/);
}

function testApiAndIndexes() {
  assert.equal(existsSync(resolve(ROOT, "app/api/home/markets/route.ts")), true);
  assert.equal(existsSync(resolve(ROOT, "app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route.ts")), true);
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /chainId, lastSwapAt/);
  assert.match(schema, /@@index\(\[poolId\]\)/);
  assert.match(schema, /@@index\(\[poolAddress\]\)/);
  const pkg = read("package.json");
  assert.match(pkg, /validate:home-markets-v1/);
}

function main() {
  testStartBlocksProven();
  testHistoryDoesNotCollideWithLive();
  testPairFiFirstAndTrending();
  testVenueChips();
  testPublicV1Surfaces();
  testPairNameSearch();
  testSearchAndRouting();
  testWindowAnchorIsNotAStalePrint();
  testApiAndIndexes();
  console.log("validate-home-markets-v1: ok");
}

main();
