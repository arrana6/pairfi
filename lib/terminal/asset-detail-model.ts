/**
 * Presentation helpers for the Discovery token detail surface.
 * Pure: no React, no fetching. Missing figures stay missing — never filled with 0.
 */
import type { DiscoveryMarketRow } from "@/hooks/use-api";
import {
  present24hVolumeUsd,
  presentLiquidityUsd,
  screenerMarketHref,
  type ScreenerPresent,
} from "@/components/terminal/market-screener-model";
import { discoveryAssetHref, parseMarketKey } from "@/lib/terminal/market-ref";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import { venueChipLabel } from "@/lib/discovery/graph-model";
import { tokenAmount } from "@/lib/discovery/terminal";

export const ASSET_WINDOWS_MISSING_REASON =
  "5m and 1h windows are not sent on the Discovery asset payload. Open a pool for window metrics.";

export const ASSET_TOKEN_CANDLES_MISSING_REASON =
  "Token-level candles are not indexed. The chart uses one selected pool's candle API.";

export const ASSET_TOKEN_TRADES_MISSING_REASON =
  "Token-level trades are not indexed. This tape is the selected pool's retained swaps, not a blended token history.";

export const ASSET_NO_MARKET_TRADES_REASON =
  "No indexed market for this token, so no pool trade tape was requested. That is not proof the token never traded on-chain.";

export const ASSET_REQUESTED_POOL_MISSING_REASON =
  "The requested pool is not in this token's indexed markets. No other pool's candles or trades were substituted.";

export type AssetPresent = ScreenerPresent;

export function discoveryAssetAddress(raw: string | null | undefined): string | null {
  return normalizeDiscoveryAddress(raw);
}

export function assetTokenHref(address: string): string {
  return discoveryAssetHref(address);
}

export function presentAssetMetadataStatus(status: string | null | undefined): string {
  const raw = (status ?? "").trim();
  if (!raw) return "Metadata status unavailable";
  if (raw === "RESOLVED" || raw === "OK") return "On-chain metadata read. This is not an endorsement.";
  if (raw === "FAILED" || raw === "not_a_token_interface") return "On-chain metadata could not be read.";
  if (raw === "UNSAFE") return "Metadata marked unsafe. Figures stay unverified.";
  if (raw === "not_read") return "Metadata has not been read.";
  return `Metadata status ${raw}. This is not an endorsement.`;
}

export function presentAssetSupply(
  totalSupply: string | null | undefined,
  decimals: number | null | undefined,
): AssetPresent {
  const amount = tokenAmount(totalSupply, decimals);
  if (amount == null) {
    return { kind: "unavailable", reason: "Total supply needs indexed raw supply and decimals." };
  }
  return { kind: "value", value: amount };
}

export function presentTrades24h(row: Pick<DiscoveryMarketRow, "trades24h" | "metricsCoverage">): AssetPresent {
  if (row.metricsCoverage === "incomplete") {
    return { kind: "unavailable", reason: "Partial 24h coverage — trade count withheld until coverage is complete." };
  }
  if (row.trades24h != null && Number.isFinite(row.trades24h)) {
    return { kind: "value", value: row.trades24h };
  }
  return { kind: "unavailable", reason: "24h trades not reported for this pool." };
}

export function presentChange24h(row: Pick<DiscoveryMarketRow, "change24hPct">): AssetPresent {
  if (row.change24hPct != null && String(row.change24hPct).trim() !== "") {
    return { kind: "value", value: row.change24hPct };
  }
  return { kind: "unavailable", reason: "24h change is not on the Discovery asset payload for this pool." };
}

export function presentAssetPrice(row: Pick<DiscoveryMarketRow, "priceUsd" | "priceQuote" | "quote">): {
  usd: string | null;
  quote: string | null;
  quoteSymbol: string;
  reason: string | null;
} {
  const quoteSymbol = row.quote.symbol?.trim() || "quote";
  if (row.priceUsd != null && String(row.priceUsd).trim() !== "") {
    return { usd: row.priceUsd, quote: row.priceQuote, quoteSymbol, reason: null };
  }
  if (row.priceQuote != null && String(row.priceQuote).trim() !== "") {
    return { usd: null, quote: row.priceQuote, quoteSymbol, reason: "USD price unavailable. Quote price is indexed." };
  }
  return { usd: null, quote: null, quoteSymbol, reason: "No indexed price for this pool." };
}

export const DEX_UNAVAILABLE_LABEL = "DEX unavailable";

export function presentPoolDex(row: {
  venueId: string;
  venueName?: string | null;
  classification?: string | null;
}): string {
  if ((row.classification ?? "").toUpperCase() === "UNISWAP_V3") return "Uniswap V3";
  const label = venueChipLabel({
    classification: row.classification,
    venueName: row.venueName,
    venueId: row.venueId,
  });
  return label === "DEX" ? DEX_UNAVAILABLE_LABEL : label;
}

/**
 * Token-level totals are shown only when every listed pool reports the figure.
 * A missing pool value withholds the total; it is never treated as zero.
 */
export function presentCompleteUsdSum(
  rows: readonly Pick<DiscoveryMarketRow, "liquidityUsd" | "volume24hUsd" | "metricsCoverage" | "venueId">[],
  field: "liquidityUsd" | "volume24hUsd",
): AssetPresent {
  if (rows.length === 0) {
    return { kind: "unavailable", reason: "No indexed pools for this token." };
  }
  let sum = 0;
  for (const row of rows) {
    const present = field === "liquidityUsd" ? presentLiquidityUsd(row) : present24hVolumeUsd(row);
    if (present.kind !== "value") {
      return {
        kind: "unavailable",
        reason:
          field === "liquidityUsd"
            ? "USD liquidity is missing on at least one indexed pool, so a token total is withheld."
            : "24h USD volume is missing on at least one indexed pool, so a token total is withheld.",
      };
    }
    const n = Number(present.value);
    if (!Number.isFinite(n)) {
      return { kind: "unavailable", reason: "An indexed USD figure could not be read as a number." };
    }
    sum += n;
  }
  return { kind: "value", value: String(sum) };
}

export function presentCompleteTradeSum(
  rows: readonly Pick<DiscoveryMarketRow, "trades24h" | "metricsCoverage">[],
): AssetPresent {
  if (rows.length === 0) {
    return { kind: "unavailable", reason: "No indexed pools for this token." };
  }
  let sum = 0;
  for (const row of rows) {
    const present = presentTrades24h(row);
    if (present.kind !== "value") {
      return { kind: "unavailable", reason: "24h trades are missing on at least one indexed pool, so a token total is withheld." };
    }
    sum += Number(present.value);
  }
  return { kind: "value", value: sum };
}

export function uniqueVenueLabels(
  rows: readonly { venueId: string; venueName?: string | null; classification?: string | null }[],
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const row of rows) {
    const label = presentPoolDex(row);
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

/**
 * Chart pool: explicit `pool` query (marketKey) if it belongs to this token, otherwise the first
 * API row. API order is newest-created first. Liquidity is not used to invent a primary pool.
 */
export function selectChartMarket(
  markets: readonly DiscoveryMarketRow[],
  poolParam: string | null | undefined,
): DiscoveryMarketRow | null {
  if (markets.length === 0) return null;
  const wanted = typeof poolParam === "string" ? poolParam.trim() : "";
  if (wanted) {
    const byKey = markets.find((row) => row.marketKey === wanted);
    if (byKey) return byKey;
    const ref = parseMarketKey(wanted);
    if (ref) {
      const byRef = markets.find(
        (row) => row.chainId === ref.chainId && row.venueId === ref.venueId && row.poolId === ref.poolId,
      );
      if (byRef) return byRef;
    }
    return null;
  }
  return markets[0] ?? null;
}

export function assetMarketHref(row: Pick<DiscoveryMarketRow, "chainId" | "venueId" | "poolId">): string | null {
  return screenerMarketHref(row);
}

export function assetChartHref(address: string, marketKey: string): string {
  return `${discoveryAssetHref(address)}?pool=${encodeURIComponent(marketKey)}`;
}

export function windowsMissingOnAssetPayload(row: Pick<DiscoveryMarketRow, "windows">): boolean {
  return row.windows == null;
}
