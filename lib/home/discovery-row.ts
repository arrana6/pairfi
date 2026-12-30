import { displaySymbol } from "@/lib/discovery/metadata";
import type { HomeMarketRow } from "./markets";
import type { DiscoveryMarketView } from "@/lib/discovery/view";
import { venueChipLabel } from "@/lib/discovery/graph-model";
export function discoveryRow(
  view: DiscoveryMarketView,
  extras: { change24hPct?: string | null; volumeQuote?: string | null; liquidityQuote?: string | null } = {},
): HomeMarketRow {
  return {
    id: `discovery:${view.marketKey}`,
    source: "discovery",
    href: `/discovery/markets/${view.chainId}/${view.venueId}/${encodeURIComponent(view.poolId)}`,
    pair: view.pair,
    base: { address: view.base.address, symbol: displaySymbol(view.base), name: view.base.name },
    quote: { address: view.quote.address, symbol: displaySymbol(view.quote), name: view.quote.name },
    priceUsd: view.priceUsd,
    priceQuote: view.priceQuote,
    change24hPct: extras.change24hPct ?? null,
    liquidityUsd: view.liquidityUsd,
    liquidityQuote: extras.liquidityQuote ?? null,
    volume24hUsd: view.volume24hUsd,
    volumeQuote: extras.volumeQuote ?? null,
    trades: view.tradeCount,
    trades24h: view.trades24h,
    metricsCoverage: view.metricsCoverage,
    metricsAsOf: view.metricsAsOf,
    createdAt: view.createdAt,
    lastTradeAt: view.lastSwapAt,
    venueId: view.venueId,
    venueLabel: venueChipLabel({ classification: view.classification, venueName: view.venueName, venueId: view.venueId }),
    classification: view.classification,
    chainId: view.chainId,
    chainLabel: "Robinhood Chain Mainnet · 4663",
    native: false,
    tradingEnabled: false,
  };
}
