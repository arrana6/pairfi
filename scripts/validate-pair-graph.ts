/**
 * Deterministic Pair Graph tests. No hosted DB, no 4663 writes, no indexer changes.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getAddress } from "viem";
import { CLASSIFICATION, PAIRFI_NATIVE_VENUE_ID, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { assetId, marketKey, venueRowId } from "@/lib/discovery/identity";
import { pairGraph } from "@/lib/discovery/view";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord, DiscoveryVenueRecord } from "@/lib/discovery/types";
import {
  GRAPH_DEFAULT_COUNTERPARTIES,
  PAIR_GRAPH_EMPTY_MESSAGE,
  PAIR_GRAPH_FILTERED_MESSAGE,
  PAIR_GRAPH_MALFORMED_MESSAGE,
  buildPairGraphView,
  discoveryMarketHref,
  filterEdges,
  layoutPairGraph,
  normalizeRelationships,
  pairGraphHref,
  parseGraphFilters,
  venueLabel,
  compactEdgeCaption,
  formatFeeTier,
} from "@/lib/discovery/graph-model";

const ROOT = resolve(process.cwd());
const CHAIN = 4663;
const ABC = getAddress("0x1111111111111111111111111111111111111111");
const TSLA = getAddress("0x2222222222222222222222222222222222222222");
const GOLD = getAddress("0x3333333333333333333333333333333333333333");

function read(rel: string) {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

function asset(address: string, symbol: string, name = symbol): DiscoveryAssetRecord {
  const normalized = address.toLowerCase();
  return {
    id: assetId(CHAIN, normalized),
    chainId: CHAIN,
    address,
    normalizedAddress: normalized,
    name,
    symbol,
    decimals: 18,
    totalSupply: "1000000000000000000000000",
    firstSeenBlock: 1n,
    firstSeenAt: new Date("2026-09-01T00:00:00.000Z"),
    source: "test",
    metadataStatus: "RESOLVED",
    metadataError: null,
  };
}

function venue(venueId: string, name: string, protocol: string): DiscoveryVenueRecord {
  return {
    id: venueRowId(CHAIN, venueId),
    venueId,
    name,
    protocol,
    chainId: CHAIN,
    factory: "0x0000000000000000000000000000000000000001",
    version: "1",
    enabled: true,
  };
}

function market(input: {
  venueId: string;
  poolId: string;
  base: DiscoveryAssetRecord;
  quote: DiscoveryAssetRecord;
  classification: string;
  liquidityUsd?: string | null;
  volume24hUsd?: string | null;
  priceUsd?: string | null;
  status?: DiscoveryMarketRecord["status"];
  createdAt?: Date;
}): DiscoveryMarketRecord {
  const key = marketKey(CHAIN, input.venueId, input.poolId);
  return {
    id: key,
    chainId: CHAIN,
    marketKey: key,
    venueRowId: venueRowId(CHAIN, input.venueId),
    venueId: input.venueId,
    poolId: input.poolId.toLowerCase(),
    poolAddress: input.poolId.length === 42 ? input.poolId : null,
    baseAssetId: input.base.id,
    quoteAssetId: input.quote.id,
    currency0: input.base.address,
    currency1: input.quote.address,
    feeTier: 3000,
    hooks: null,
    tickSpacing: 60,
    createdBlock: 100n,
    createdAt: input.createdAt ?? new Date("2026-09-10T00:00:00.000Z"),
    discoveredAt: new Date("2026-09-10T00:01:00.000Z"),
    status: input.status ?? "ACTIVE",
    classification: input.classification as DiscoveryMarketRecord["classification"],
    sqrtPriceX96: null,
    tick: null,
    liquidity: "1000",
    priceQuote: "1.25",
    priceUsd: input.priceUsd ?? "1.25",
    liquidityUsd: input.liquidityUsd ?? "10000",
    tradeCount: 4,
    buyCount: 2,
    sellCount: 2,
    lastSwapAt: null,
    lastSwapBlock: null,
    createdTxHash: null,
    createdLogIndex: null,
  };
}

const abc = asset(ABC, "ABC", "Alpha");
const weth = asset(WETH_ADDRESS, "WETH", "Wrapped Ether");
const usdg = asset(USDG_ADDRESS, "USDG", "GUSD");
const tsla = asset(TSLA, "TSLA", "Tesla");
const gold = asset(GOLD, "GOLD", "Gold");
const venues = new Map<string, DiscoveryVenueRecord>([
  [venueRowId(CHAIN, "uniswap-v4"), venue("uniswap-v4", "Uniswap V4", "UNISWAP_V4")],
  [venueRowId(CHAIN, "uniswap-v2"), venue("uniswap-v2", "Uniswap V2", "UNISWAP_V2")],
  [venueRowId(CHAIN, PAIRFI_NATIVE_VENUE_ID), venue(PAIRFI_NATIVE_VENUE_ID, "DEXOMO", "PAIRFI_NATIVE")],
]);
const assets = new Map([abc, weth, usdg, tsla, gold].map((a) => [a.id, a]));

function graphResponse(markets: DiscoveryMarketRecord[]) {
  return pairGraph({ asset: abc, markets, assets, venues });
}

function testVenueLabels() {
  assert.equal(venueLabel({ classification: CLASSIFICATION.PAIRFI_NATIVE, venueId: PAIRFI_NATIVE_VENUE_ID }), "PAIRFI");
  assert.equal(venueLabel({ classification: CLASSIFICATION.UNISWAP_V4, venueId: "uniswap-v4", venueName: "Uniswap V4" }), "UNISWAP V4");
  assert.equal(venueLabel({ venueId: "uniswap-v2", venueName: "Uniswap V2" }), "UNISWAP V2");
  assert.equal(formatFeeTier(3000), "0.3%");
  assert.equal(formatFeeTier(0), null);
  assert.equal(formatFeeTier(8_388_608), null);
  assert.equal(
    compactEdgeCaption({ venueLabel: "UNISWAP V4", feeTier: 500, pair: "ABC/WETH", poolId: "0xabc" }),
    "UNISWAP V4 0.05%",
  );
  assert.equal(
    compactEdgeCaption({ venueLabel: "UNISWAP V4", feeTier: 8_388_608, pair: "ABC/WETH", poolId: "0xabc" }),
    "UNISWAP V4",
  );
}

function testNavigationUsesIdentityNotSymbol() {
  const href = discoveryMarketHref(4663, "uniswap-v4", "0xabc0000000000000000000000000000000000000000000000000000000000001");
  assert.match(href, /\/discovery\/markets\/4663\/uniswap-v4\//);
  assert.equal(href.includes("ABC"), false);
  assert.equal(pairGraphHref(ABC, "discovery"), `/discovery/assets/${ABC.toLowerCase()}/graph`);
  assert.equal(pairGraphHref(ABC, "assets"), `/assets/${ABC.toLowerCase()}/graph`);
}

function testNoMarketAsset() {
  const response = graphResponse([]);
  const view = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.equal(view.empty, true);
  assert.equal(view.emptyMessage, PAIR_GRAPH_EMPTY_MESSAGE);
  assert.equal(view.visibleNodes.length, 0);
  assert.equal(view.layout, null);
  assert.equal(view.center?.symbol, "ABC");
}

function testSingleMarketAsset() {
  const response = graphResponse([
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc0000000000000000000000000000000000000000000000000000000000001",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.UNISWAP_V4,
    }),
  ]);
  const view = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.equal(view.empty, false);
  assert.equal(view.visibleNodes.length, 1);
  assert.equal(view.visibleEdges.length, 1);
  assert.equal(view.visibleNodes[0]?.symbol, "WETH");
  assert.equal(view.visibleEdges[0]?.venueLabel, "UNISWAP V4");
  assert.equal(view.layout?.nodes.some((n) => n.isCenter && n.symbol === "ABC"), true);
}

function testSameTokenMultipleMarkets() {
  const response = graphResponse([
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc0000000000000000000000000000000000000000000000000000000000001",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.UNISWAP_V4,
      liquidityUsd: "50000",
    }),
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc0000000000000000000000000000000000000000000000000000000000002",
      base: abc,
      quote: usdg,
      classification: CLASSIFICATION.UNISWAP_V4,
      liquidityUsd: "8000",
    }),
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc0000000000000000000000000000000000000000000000000000000000003",
      base: abc,
      quote: tsla,
      classification: CLASSIFICATION.UNISWAP_V4,
      liquidityUsd: "1200",
    }),
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc0000000000000000000000000000000000000000000000000000000000004",
      base: abc,
      quote: gold,
      classification: CLASSIFICATION.UNISWAP_V4,
      liquidityUsd: "900",
    }),
  ]);
  const view = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.equal(view.filteredCount, 4);
  assert.equal(view.visibleNodes.length, 4);
  const symbols = view.visibleNodes.map((n) => n.symbol).sort();
  assert.deepEqual(symbols, ["GOLD", "TSLA", "USDG", "WETH"]);
  assert.equal(new Set(view.visibleEdges.map((e) => e.marketKey)).size, 4);
}

function testSamePairMultipleVenues() {
  const v4 = market({
    venueId: "uniswap-v4",
    poolId: "0xabc00000000000000000000000000000000000000000000000000000000000v4",
    base: abc,
    quote: weth,
    classification: CLASSIFICATION.UNISWAP_V4,
    liquidityUsd: "1000",
  });
  const pairfi = market({
    venueId: PAIRFI_NATIVE_VENUE_ID,
    poolId: "0xabc00000000000000000000000000000000000000000000000000000000000pf",
    base: abc,
    quote: weth,
    classification: CLASSIFICATION.PAIRFI_NATIVE,
    liquidityUsd: "400",
  });
  const response = graphResponse([v4, pairfi]);
  assert.equal(response.relationships.length, 2);
  assert.equal(new Set(response.relationships.map((r) => r.marketKey)).size, 2);
  assert.equal(new Set(response.relationships.map((r) => r.venueId)).size, 2);
  const view = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.equal(view.visibleNodes.length, 1);
  assert.equal(view.visibleEdges.length, 2);
  const labels = view.visibleEdges.map((e) => e.venueLabel).sort();
  assert.deepEqual(labels, ["PAIRFI", "UNISWAP V4"]);
  const liqs = view.visibleEdges.map((e) => e.liquidityUsd).sort();
  assert.deepEqual(liqs, ["1000", "400"]);
  assert.equal(view.visibleEdges.some((e) => e.liquidityUsd === "1400"), false);
  const layout = layoutPairGraph(view.center!, view.visibleNodes, view.visibleEdges);
  assert.equal(layout.edges.length, 2);
  assert.notEqual(layout.edges[0]?.d, layout.edges[1]?.d);
}

function testVenueFiltering() {
  const response = graphResponse([
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc00000000000000000000000000000000000000000000000000000000000v4",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.UNISWAP_V4,
    }),
    market({
      venueId: "uniswap-v2",
      poolId: "0x4444444444444444444444444444444444444444",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.OTHER_SUPPORTED_DEX,
    }),
    market({
      venueId: PAIRFI_NATIVE_VENUE_ID,
      poolId: "0xabc00000000000000000000000000000000000000000000000000000000000pf",
      base: abc,
      quote: usdg,
      classification: CLASSIFICATION.PAIRFI_NATIVE,
    }),
  ]);
  const all = normalizeRelationships(response).edges;
  assert.equal(filterEdges(all, { venue: "uniswap-v4", activeOnly: false, minLiquidityUsd: null }).length, 1);
  assert.equal(filterEdges(all, { venue: "pairfi-native", activeOnly: false, minLiquidityUsd: null }).length, 1);
  assert.equal(filterEdges(all, { venue: "other", activeOnly: false, minLiquidityUsd: null }).length, 1);
  const inactive = buildPairGraphView({
    response: pairGraph({
      asset: abc,
      markets: [
        market({
          venueId: "uniswap-v4",
          poolId: "0xabc00000000000000000000000000000000000000000000000000000000000nl",
          base: abc,
          quote: weth,
          classification: CLASSIFICATION.UNISWAP_V4,
          status: "NO_LIQUIDITY",
        }),
      ],
      assets,
      venues,
    }),
    filters: { venue: "all", activeOnly: true, minLiquidityUsd: null },
  });
  assert.equal(inactive.empty, true);
  assert.equal(inactive.emptyMessage, PAIR_GRAPH_FILTERED_MESSAGE);
  const minLiq = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: 1_000_000 },
  });
  assert.equal(minLiq.empty, true);
}

function testRelationshipApiRendering() {
  const response = graphResponse([
    market({
      venueId: "uniswap-v4",
      poolId: "0xabc00000000000000000000000000000000000000000000000000000000000v4",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.UNISWAP_V4,
    }),
    market({
      venueId: PAIRFI_NATIVE_VENUE_ID,
      poolId: "0xabc00000000000000000000000000000000000000000000000000000000000pf",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.PAIRFI_NATIVE,
    }),
  ]);
  assert.equal(response.asset.symbol, "ABC");
  assert.ok(response.relationships.every((r) => r.marketKey && r.poolId && r.chainId === CHAIN && r.pair && r.venueId));
  const view = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.ok(view.visibleEdges.every((e) => e.href === discoveryMarketHref(e.chainId, e.venueId, e.poolId)));
  assert.ok(view.visibleEdges.every((e) => !e.href.toLowerCase().includes("abc/weth")));
}

function testDuplicateEdgePrevention() {
  const rel = {
    quoteAsset: { address: WETH_ADDRESS, normalizedAddress: WETH_ADDRESS.toLowerCase(), name: "Wrapped Ether", symbol: "WETH" },
    marketKey: "4663:uniswap-v4:0xabc",
    chainId: 4663,
    poolId: "0xabc",
    venueId: "uniswap-v4",
    venueName: "Uniswap V4",
    classification: CLASSIFICATION.UNISWAP_V4,
    pair: "ABC/WETH",
    liquidityUsd: "10",
    priceUsd: "1",
    tradeCount: 1,
    createdAt: "2026-09-10T00:00:00.000Z",
  };
  const normalized = normalizeRelationships({
    asset: { address: ABC, normalizedAddress: ABC.toLowerCase(), symbol: "ABC", name: "Alpha" },
    marketCount: 2,
    relationships: [rel, { ...rel }, { ...rel, marketKey: "4663:uniswap-v4:0xABC" }],
  });
  assert.equal(normalized.edges.length, 1);
  assert.ok(normalized.skippedDuplicates >= 1);
}

function testMalformedMarketData() {
  const view = buildPairGraphView({
    response: {
      asset: { address: ABC, normalizedAddress: ABC.toLowerCase(), symbol: "ABC", name: "Alpha" },
      marketCount: 4,
      relationships: [
        null,
        {},
        { marketKey: "not-a-key", quoteAsset: { symbol: "WETH" } },
        {
          marketKey: "4663:uniswap-v4:0xabc",
          venueId: "uniswap-v4",
          classification: CLASSIFICATION.UNISWAP_V4,
          quoteAsset: { address: WETH_ADDRESS, symbol: "WETH", name: "WETH", normalizedAddress: WETH_ADDRESS.toLowerCase() },
        },
      ],
    },
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.equal(view.skippedMalformed >= 3, true);
  assert.equal(view.visibleEdges.length, 1);
  assert.equal(view.empty, false);

  const allBad = buildPairGraphView({
    response: {
      asset: { address: ABC, normalizedAddress: ABC.toLowerCase(), symbol: "ABC", name: "Alpha" },
      marketCount: 2,
      relationships: [null, { marketKey: "nope" }],
    },
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
  });
  assert.equal(allBad.empty, true);
  assert.equal(allBad.emptyMessage, PAIR_GRAPH_MALFORMED_MESSAGE);
  assert.doesNotThrow(() => buildPairGraphView({ response: { broken: true }, filters: { venue: "all", activeOnly: false, minLiquidityUsd: null } }));
}

function testManyMarketsPagination() {
  const markets = Array.from({ length: 30 }, (_, i) => {
    const addr = getAddress(`0x${(i + 10).toString(16).padStart(40, "0")}`);
    const other = asset(addr, `T${i}`, `Token ${i}`);
    assets.set(other.id, other);
    return market({
      venueId: "uniswap-v4",
      poolId: `0xabc${i.toString(16).padStart(61, "0")}`,
      base: abc,
      quote: other,
      classification: CLASSIFICATION.UNISWAP_V4,
      liquidityUsd: String(30_000 - i * 100),
    });
  });
  const view = buildPairGraphView({
    response: graphResponse(markets),
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
    visibleLimit: GRAPH_DEFAULT_COUNTERPARTIES,
    listOffset: 0,
    listPageSize: 25,
  });
  assert.equal(view.visibleNodes.length, GRAPH_DEFAULT_COUNTERPARTIES);
  assert.equal(view.hiddenNodeCount, 22);
  assert.equal(view.canLoadMore, true);
  assert.equal(view.listEdges.length, 25);
  assert.equal(view.listHasMore, true);
  const expanded = buildPairGraphView({
    response: graphResponse(markets),
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
    visibleLimit: view.nextVisibleLimit,
  });
  assert.equal(expanded.visibleNodes.length, 16);
}

function testClickNavigation() {
  const response = graphResponse([
    market({
      venueId: "uniswap-v4",
      poolId: "0xdead00000000000000000000000000000000000000000000000000000000pool",
      base: abc,
      quote: weth,
      classification: CLASSIFICATION.UNISWAP_V4,
    }),
  ]);
  const view = buildPairGraphView({
    response,
    filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
    routeBase: "discovery",
  });
  const edge = view.visibleEdges[0]!;
  assert.equal(edge.href, `/discovery/markets/4663/uniswap-v4/${encodeURIComponent(edge.poolId)}`);
  assert.equal(view.visibleNodes[0]?.href, `/discovery/assets/${WETH_ADDRESS.toLowerCase()}/graph`);
  assert.equal(view.center?.href, `/discovery/assets/${ABC.toLowerCase()}`);
}

function testFilterQueryParsing() {
  const filters = parseGraphFilters({
    get: (name) => ({ venue: "uniswap-v4", active: "1", minLiq: "1000" }[name] ?? null),
  });
  assert.equal(filters.venue, "uniswap-v4");
  assert.equal(filters.activeOnly, true);
  assert.equal(filters.minLiquidityUsd, 1000);
}

function testSourceIntegrationAndFallback() {
  const explorer = read("components/discovery/pair-graph-explorer.tsx");
  const list = read("components/discovery/pair-graph-list.tsx");
  const hooks = read("hooks/use-api.ts");
  const assetPage = read("app/(public)/assets/[address]/page.tsx");
  const discoveryAsset = read("app/(public)/discovery/assets/[address]/page.tsx");
  const discoveryNav = read("components/discovery/discovery-asset-nav.tsx");
  const tokenPage = read("app/(public)/tokens/[address]/page.tsx");
  const marketsPage = read("app/(public)/markets/page.tsx");
  const pairsPage = read("app/(public)/pairs/[pairId]/page.tsx");
  const graphApi = read("app/api/discovery/graph/[address]/route.ts");
  const engine = read("lib/discovery/engine.ts");
  const assetGraph = read("app/(public)/assets/[address]/graph/page.tsx");
  const discoveryGraph = read("app/(public)/discovery/assets/[address]/graph/page.tsx");
  const whyNow = read("components/terminal/why-now-panel.tsx");

  assert.equal(existsSync(resolve(ROOT, "app/(public)/discovery/assets/[address]/graph/page.tsx")), true);
  assert.equal(existsSync(resolve(ROOT, "app/(public)/assets/[address]/graph/page.tsx")), true);
  assert.match(hooks, /usePairGraph = \(address: string \| undefined\) =>[\s\S]*?null, \/\/ Capability unavailable: never fetch or prefetch the unfinished backend\./);
  assert.doesNotMatch(hooks, /\/api\/discovery\/graph\//);
  assert.match(graphApi, /capabilityResponse\(\)/);
  assert.doesNotMatch(graphApi, /getPairGraph/);
  assert.match(explorer, /Pair Graph unavailable/);
  assert.match(explorer, /The graph data service is not connected\./);
  assert.doesNotMatch(explorer, /usePairGraph|PairGraphCanvas|PairGraphList|Open market|Open passport/);
  for (const page of [assetGraph, discoveryGraph]) {
    assert.match(page, /<h1>Pair Graph unavailable<\/h1>/);
    assert.match(page, /The graph data service is not connected\./);
    assert.doesNotMatch(page, /usePairGraph|getPairGraph/);
  }
  assert.match(whyNow, /walletsHref\.includes\("\/graph"\)/);
  assert.match(whyNow, /Wallet graph unavailable until its data service is connected\./);
  assert.doesNotMatch(assetPage, /Pair Graph/);
  assert.match(assetPage, /Markets using/);
  const discoveryAssetWorkspace = read("components/terminal/discovery-asset-workspace.tsx");
  assert.match(`${discoveryAsset}\n${discoveryAssetWorkspace}`, /DiscoveryAssetNav/);
  assert.match(discoveryAssetWorkspace, /DiscoveryAssetMarkets/);
  assert.doesNotMatch(discoveryNav, /Pair Graph/);
  assert.doesNotMatch(tokenPage, /Pair Graph/);
  assert.equal(existsSync(resolve(ROOT, "lib/discovery/graph-model.ts")), true);
  assert.equal(marketsPage.includes("PairGraphExplorer"), false);
  assert.equal(pairsPage.includes("PairGraphExplorer"), false);
  assert.doesNotMatch(explorer, /risk score|trust score|safety score|AI rating/i);
  assert.doesNotMatch(list, /risk score|trust score|safety score|AI rating/i);
  assert.equal(engine.includes("pair graph"), false);
}

function main() {
  testVenueLabels();
  testNavigationUsesIdentityNotSymbol();
  testNoMarketAsset();
  testSingleMarketAsset();
  testSameTokenMultipleMarkets();
  testSamePairMultipleVenues();
  testVenueFiltering();
  testRelationshipApiRendering();
  testDuplicateEdgePrevention();
  testMalformedMarketData();
  testManyMarketsPagination();
  testClickNavigation();
  testFilterQueryParsing();
  testSourceIntegrationAndFallback();
  console.log("validate-pair-graph: ok");
}

main();
