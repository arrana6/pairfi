/**
 * TEST ONLY visual fixture. Synthetic evidence for local layout QA.
 * It is not a Discovery market, not a price, and not enabled in hosted builds.
 * No database, bearer token, or network read lives here.
 */
import { USDG_ADDRESS } from "@/lib/discovery/constants";
import type { DiscoveryMarketRow, DiscoveryMarketDetailResponse } from "@/hooks/use-api";
import type { TerminalMarketsResponse } from "@/hooks/use-api";

export const VISUAL_FIXTURE_NOTICE = "TEST ONLY — synthetic evidence, not a Discovery market or a live price.";

const HISTORICAL = "2026-11-01T00:00:00.000Z";
const VERIFIED_AT = "2026-12-01T12:00:00.000Z";
const SUPPLY = "1000000000000000000000000";

export const FIXTURE_POOLS = {
  unverified: "0x1111111111111111111111111111111111110a11",
  verified: "0x2222222222222222222222222222222222220b22",
  missing: "0x3333333333333333333333333333333333330c33",
} as const;

/** Hosted Preview and production never serve this, even if the flag is copied into the environment. */
export function visualFixtureEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === "production") return false;
  if (env.VERCEL === "1") return false;
  return env.DEXOMO_VISUAL_FIXTURE === "1";
}

type FixtureKind = keyof typeof FIXTURE_POOLS;

function kindForPool(poolId: string): FixtureKind | null {
  const id = poolId.toLowerCase();
  for (const [kind, pool] of Object.entries(FIXTURE_POOLS) as [FixtureKind, string][]) {
    if (pool.toLowerCase() === id) return kind;
  }
  return null;
}

function market(kind: FixtureKind): DiscoveryMarketRow {
  const poolId = FIXTURE_POOLS[kind];
  const base = {
    unverified: { symbol: "TESTONLY-UNVERIFIED-PAIR", name: "TEST ONLY unverified historical price" },
    verified: { symbol: "TESTVER", name: "TEST ONLY synthetic verified price" },
    missing: { symbol: "TESTMISSING", name: "TEST ONLY missing provenance" },
  }[kind];
  const priced = kind !== "missing";
  return {
    marketKey: `4663:uniswap-v2:${poolId}`,
    chainId: 4663,
    venueId: "uniswap-v2",
    venueName: "Uniswap V2",
    classification: "UNISWAP_V2",
    pair: `${base.symbol}/USDG`,
    poolId,
    poolAddress: poolId,
    base: {
      address: `0x${kind === "unverified" ? "a1" : kind === "verified" ? "b2" : "c3"}${"0".repeat(38)}`,
      symbol: base.symbol,
      name: base.name,
      decimals: 18,
      totalSupply: kind === "missing" ? null : SUPPLY,
    },
    quote: { address: USDG_ADDRESS, symbol: "USDG", name: "TEST ONLY quote", decimals: 6 },
    priceQuote: priced ? "1.25" : null,
    priceUsd: priced ? "1.25" : null,
    liquidity: null,
    liquidityUsd: null,
    volume24hUsd: null,
    tradeCount: priced ? 1 : 0,
    trades24h: null,
    buys24h: null,
    sells24h: null,
    metricsCoverage: "incomplete",
    metricsAsOf: null,
    createdAt: HISTORICAL,
    discoveredAt: HISTORICAL,
    lastSwapAt: priced ? HISTORICAL : null,
    status: "test-only",
    feeTier: 3000,
    buyCount: priced ? 1 : 0,
    sellCount: 0,
    ...(kind === "unverified"
      ? { priceProvenance: { reliability: "unverified" as const, observedAt: HISTORICAL, basis: "TEST ONLY historical indexer observation" } }
      : kind === "verified"
        ? { priceProvenance: { reliability: "verified" as const, observedAt: VERIFIED_AT, basis: "TEST ONLY synthetic certification" } }
        : {}),
  };
}

export function visualFixtureDetail(chainId: number, venueId: string, poolId: string): (DiscoveryMarketDetailResponse & { fixtureNotice: string }) | null {
  if (chainId !== 4663 || venueId !== "uniswap-v2") return null;
  const kind = kindForPool(poolId);
  if (!kind) return null;
  return {
    market: market(kind),
    swaps: [],
    relatedMarkets: [],
    analyticsOnly: true,
    chainLabel: "TEST ONLY · Robinhood Chain 4663",
    fixtureNotice: VISUAL_FIXTURE_NOTICE,
  };
}

export function visualFixtureCandles(interval: string) {
  return { interval, completeness: "unverified" as const, freshness: "stale" as const, candles: [] };
}

function homeRow(kind: FixtureKind) {
  const row = market(kind);
  return {
    id: row.marketKey,
    source: "discovery" as const,
    href: `/discovery/markets/4663/uniswap-v2/${row.poolId}`,
    pair: row.pair,
    base: { address: row.base.address, symbol: row.base.symbol ?? "TEST", name: row.base.name },
    quote: { address: row.quote.address, symbol: row.quote.symbol ?? "USDG", name: row.quote.name },
    priceUsd: row.priceUsd,
    priceQuote: row.priceQuote,
    change24hPct: null,
    liquidityUsd: null,
    volume24hUsd: null,
    trades: row.tradeCount,
    trades24h: null,
    metricsCoverage: "incomplete" as const,
    metricsAsOf: null,
    createdAt: HISTORICAL,
    lastTradeAt: row.lastSwapAt ?? null,
    venueId: "uniswap-v2",
    venueLabel: "Uniswap V2",
    classification: "UNISWAP_V2",
    chainId: 4663,
    chainLabel: "Robinhood Chain",
    native: false,
    tradingEnabled: false,
    statusLabel: "TEST ONLY",
  };
}

/** Local board payload. Gainers and Losers stay empty so recency rows are never ranked. */
export function visualFixtureTerminal(params: URLSearchParams): TerminalMarketsResponse {
  const board = params.get("board") || "all";
  const unavailable = params.get("fixtureCase") === "unavailable";
  const movers = board === "gainers" || board === "losers";
  const notice = VISUAL_FIXTURE_NOTICE;
  return {
    markets: movers || unavailable ? [] : (Object.keys(FIXTURE_POOLS) as FixtureKind[]).map(homeRow),
    count: movers || unavailable ? 0 : 3,
    nextOffset: null,
    pairFiCount: 0,
    discoveryCount: movers || unavailable ? 0 : 3,
    discoveryError: unavailable ? `${notice} Discovery is not connected, so no markets are claimed` : null,
    nativeError: null,
    rankingError: !unavailable && movers ? `${notice} ${board === "gainers" ? "Gainers" : "Losers"} ranking is not available.` : null,
    board: !unavailable && movers ? "all" : board,
    venue: params.get("venue") || "all",
    indexer: {
      freshness: "stale",
      venues: [
        { venueId: "uniswap-v2", lastBlock: "10", updatedAt: HISTORICAL },
        { venueId: "uniswap-v4", lastBlock: "11", updatedAt: HISTORICAL },
      ],
    },
    warnings: [notice],
    meta: { freshness: "stale", coverage: "incomplete", warnings: [notice] },
  };
}
