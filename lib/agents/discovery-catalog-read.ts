/**
 * Read-only newest-first Discovery catalog preview for Watchers & Hunters.
 * Reuses the existing Discovery list read. Does not rank, invent figures, or scan.
 * Incomplete coverage withholds volume and trade totals. A blank is never treated as zero.
 */
import type { MetricRead } from "@/lib/agents/attached-market-read";
import { DISCOVERY_CHAIN_ID, discoveryMarketHref, isDiscoveryMarketRef, marketRefFrom } from "@/lib/terminal/market-ref";

export type DiscoveryCatalogRow = {
  href: string;
  pair: string | null;
  venueId: string;
  poolId: string;
  marketKey: string;
  metricsCoverage: "complete" | "incomplete" | "unavailable";
  priceUsd: MetricRead;
  liquidityUsd: MetricRead;
  volume24hUsd: MetricRead;
  trades24h: MetricRead;
};

export type DiscoveryCatalogPreview = {
  available: boolean;
  reason: string | null;
  ranking: string | null;
  rankingReason: string | null;
  markets: DiscoveryCatalogRow[];
};

export type DiscoveryCatalogReader = () => Promise<unknown>;

const PREVIEW_LIMIT = 8;

export function unavailableDiscoveryCatalog(reason: string): DiscoveryCatalogPreview {
  return {
    available: false,
    reason,
    ranking: null,
    rankingReason: null,
    markets: [],
  };
}

export function discoveryCatalogPreviewFromPayload(payload: unknown): DiscoveryCatalogPreview {
  if (!payload || typeof payload !== "object") {
    return unavailableDiscoveryCatalog("Discovery catalog payload is not usable.");
  }
  const page = payload as { markets?: unknown; ranking?: unknown; rankingReason?: unknown };
  if (!Array.isArray(page.markets)) {
    return unavailableDiscoveryCatalog("Discovery catalog payload is not usable.");
  }
  const markets: DiscoveryCatalogRow[] = [];
  for (const item of page.markets.slice(0, PREVIEW_LIMIT)) {
    const row = catalogRowFromMarket(item);
    if (row) markets.push(row);
  }
  return {
    available: true,
    reason: markets.length === 0 ? "Discovery returned no markets. No catalog rows are invented." : null,
    ranking: typeof page.ranking === "string" ? page.ranking : null,
    rankingReason: typeof page.rankingReason === "string" && page.rankingReason.trim() ? page.rankingReason.trim() : null,
    markets,
  };
}

export async function loadDiscoveryCatalogPreview(
  reader: DiscoveryCatalogReader = defaultReader,
): Promise<DiscoveryCatalogPreview> {
  try {
    return discoveryCatalogPreviewFromPayload(await reader());
  } catch {
    return unavailableDiscoveryCatalog("Discovery catalog data is unavailable.");
  }
}

async function defaultReader(): Promise<unknown> {
  const { listDiscoveryMarkets } = await import("@/lib/discovery/queries");
  return listDiscoveryMarkets({ limit: PREVIEW_LIMIT });
}

function catalogRowFromMarket(value: unknown): DiscoveryCatalogRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const chainId = typeof row.chainId === "number" ? row.chainId : Number(row.chainId);
  const venueId = typeof row.venueId === "string" ? row.venueId : "";
  const poolId = typeof row.poolId === "string" ? row.poolId : "";
  const ref = marketRefFrom({ chainId, venueId, poolId });
  if (!ref || !isDiscoveryMarketRef(ref) || ref.chainId !== DISCOVERY_CHAIN_ID) return null;
  const coverage = row.metricsCoverage === "complete" ? "complete" : row.metricsCoverage === "incomplete" ? "incomplete" : "unavailable";
  const incomplete = coverage !== "complete";
  return {
    href: discoveryMarketHref(ref),
    pair: typeof row.pair === "string" && row.pair.trim() ? row.pair.trim() : null,
    venueId: ref.venueId,
    poolId: ref.poolId,
    marketKey: typeof row.marketKey === "string" ? row.marketKey : ref.marketKey,
    metricsCoverage: coverage,
    priceUsd: textMetric(row.priceUsd, "USD price was not reported for this pool."),
    liquidityUsd: textMetric(row.liquidityUsd, "USD liquidity was not reported for this pool."),
    volume24hUsd: incomplete
      ? { kind: "unavailable", reason: "Partial window coverage — 24h volume withheld until coverage is complete." }
      : textMetric(row.volume24hUsd, "24h USD volume was not reported for this pool."),
    trades24h: incomplete
      ? { kind: "unavailable", reason: "Partial window coverage — 24h trades withheld until coverage is complete." }
      : countMetric(row.trades24h, "24h trade count was not reported for this pool."),
  };
}

function textMetric(value: unknown, reason: string): MetricRead {
  if (typeof value === "number" && Number.isFinite(value)) return { kind: "value", value: String(value) };
  if (typeof value === "string" && value.trim()) return { kind: "value", value: value.trim() };
  return { kind: "unavailable", reason };
}

function countMetric(value: unknown, reason: string): MetricRead {
  if (typeof value === "number" && Number.isFinite(value)) return { kind: "value", value: String(value) };
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return { kind: "value", value: value.trim() };
  return { kind: "unavailable", reason };
}
