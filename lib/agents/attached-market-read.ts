/**
 * Read-only Discovery market snapshot for a saved agent attachment.
 * Reuses the existing Discovery market read. Does not open a writer, invent figures, or scan.
 * Incomplete coverage withholds volume and trade totals. A blank is never treated as zero.
 */
import { DISCOVERY_CHAIN_ID, discoveryMarketHref, isDiscoveryMarketRef, marketRefFrom, parseMarketKey } from "@/lib/terminal/market-ref";

export type MetricRead =
  | { kind: "value"; value: string }
  | { kind: "unavailable"; reason: string };

export type AttachedMarketSnapshot = {
  available: boolean;
  reason: string | null;
  href: string | null;
  marketKey: string | null;
  pair: string | null;
  venueId: string | null;
  metricsCoverage: "complete" | "incomplete" | "unavailable";
  metricsAsOf: string | null;
  priceUsd: MetricRead;
  liquidityUsd: MetricRead;
  volume24hUsd: MetricRead;
  trades24h: MetricRead;
  buys24h: MetricRead;
  sells24h: MetricRead;
};

export type DiscoveryMarketReader = (
  chainId: number,
  venueId: string,
  poolId: string,
) => Promise<unknown>;

const HREF = /^\/discovery\/markets\/(\d+)\/([^/]+)\/([^/]+)$/;

export function marketRefFromAgentHref(href: string | null | undefined) {
  if (!href) return null;
  const match = HREF.exec(href.trim());
  if (!match) return null;
  const ref = marketRefFrom({
    chainId: match[1],
    venueId: decodeURIComponent(match[2] ?? ""),
    poolId: decodeURIComponent(match[3] ?? ""),
  });
  if (!ref || !isDiscoveryMarketRef(ref) || ref.chainId !== DISCOVERY_CHAIN_ID) return null;
  return ref;
}

export function unavailableAttachedMarket(reason: string, href: string | null = null): AttachedMarketSnapshot {
  const missing = { kind: "unavailable" as const, reason };
  return {
    available: false,
    reason,
    href,
    marketKey: null,
    pair: null,
    venueId: null,
    metricsCoverage: "unavailable",
    metricsAsOf: null,
    priceUsd: missing,
    liquidityUsd: missing,
    volume24hUsd: missing,
    trades24h: missing,
    buys24h: missing,
    sells24h: missing,
  };
}

export function attachedMarketSnapshotFromPayload(
  payload: unknown,
  expected: { chainId: number; venueId: string; poolId: string; href: string },
): AttachedMarketSnapshot {
  const market = payload && typeof payload === "object" ? (payload as { market?: unknown }).market : null;
  if (!market || typeof market !== "object") {
    return unavailableAttachedMarket("Discovery market payload is not usable.", expected.href);
  }
  const row = market as Record<string, unknown>;
  const chainId = typeof row.chainId === "number" ? row.chainId : Number(row.chainId);
  const venueId = typeof row.venueId === "string" ? row.venueId : "";
  const poolId = typeof row.poolId === "string" ? row.poolId : "";
  const ref = marketRefFrom({ chainId, venueId, poolId });
  if (!ref || ref.chainId !== expected.chainId || ref.venueId !== expected.venueId || ref.poolId !== expected.poolId) {
    return unavailableAttachedMarket("Discovery returned a different market than the attached identity.", expected.href);
  }

  const coverage = row.metricsCoverage === "complete" ? "complete" : row.metricsCoverage === "incomplete" ? "incomplete" : "unavailable";
  const incomplete = coverage !== "complete";
  return {
    available: true,
    reason: null,
    href: expected.href,
    marketKey: typeof row.marketKey === "string" ? row.marketKey : ref.marketKey,
    pair: typeof row.pair === "string" && row.pair.trim() ? row.pair.trim() : null,
    venueId: ref.venueId,
    metricsCoverage: coverage,
    metricsAsOf: typeof row.metricsAsOf === "string" ? row.metricsAsOf : null,
    priceUsd: textMetric(row.priceUsd, "USD price was not reported for this pool."),
    liquidityUsd: textMetric(row.liquidityUsd, "USD liquidity was not reported for this pool."),
    volume24hUsd: incomplete
      ? { kind: "unavailable", reason: "Partial window coverage — 24h volume withheld until coverage is complete." }
      : textMetric(row.volume24hUsd, "24h USD volume was not reported for this pool."),
    trades24h: incomplete
      ? { kind: "unavailable", reason: "Partial window coverage — 24h trades withheld until coverage is complete." }
      : countMetric(row.trades24h, "24h trade count was not reported for this pool."),
    buys24h: incomplete
      ? { kind: "unavailable", reason: "Partial window coverage — 24h buys withheld until coverage is complete." }
      : countMetric(row.buys24h, "24h buy count was not reported for this pool."),
    sells24h: incomplete
      ? { kind: "unavailable", reason: "Partial window coverage — 24h sells withheld until coverage is complete." }
      : countMetric(row.sells24h, "24h sell count was not reported for this pool."),
  };
}

export async function loadAttachedMarketSnapshot(
  href: string | null | undefined,
  reader: DiscoveryMarketReader = defaultReader,
): Promise<AttachedMarketSnapshot | null> {
  if (!href) return null;
  const ref = marketRefFromAgentHref(href);
  if (!ref) return unavailableAttachedMarket("Attached market link is not a Robinhood Chain Discovery market.", href);
  const canonical = discoveryMarketHref(ref);
  try {
    const payload = await reader(ref.chainId, ref.venueId, ref.poolId);
    if (payload == null) return unavailableAttachedMarket("Discovery market was not found.", canonical);
    return attachedMarketSnapshotFromPayload(payload, { ...ref, href: canonical });
  } catch {
    return unavailableAttachedMarket("Discovery market data is unavailable.", canonical);
  }
}

async function defaultReader(chainId: number, venueId: string, poolId: string): Promise<unknown> {
  const { getDiscoveryMarket } = await import("@/lib/discovery/queries");
  return getDiscoveryMarket(chainId, venueId, poolId);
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

export function marketKeyFromAgentHref(href: string | null | undefined): string | null {
  return marketRefFromAgentHref(href)?.marketKey ?? parseMarketKey(href ?? "")?.marketKey ?? null;
}
