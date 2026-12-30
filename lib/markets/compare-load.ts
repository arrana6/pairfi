import { getDiscoveryMarket } from "@/lib/discovery/queries";
import { serviceGetMarket } from "@/lib/data/service";
import { readNativeJson, shouldRefuseHostedLocalNative } from "@/lib/native-api";
import { hostedEnvironment } from "@/lib/server/hosted-environment";
import { comparedFromValues, type ComparedMarket, type MarketIdentity } from "@/lib/markets/integration";

type NativeLoad = { detail: unknown; compared: ComparedMarket };

export function nativeComparisonSource(env: Record<string, string | undefined> = process.env): "hosted-native" | "local" | "hosted-refused" {
  if (!hostedEnvironment(env)) return "local";
  if (shouldRefuseHostedLocalNative(env)) return "hosted-refused";
  return "hosted-native";
}

export function liquidityBasisForVenue(venueId: string): string | null {
  if (venueId === "pairfi-native") return "pairfi-reserves";
  if (venueId === "uniswap-v2") return "v2-reserves-usd";
  if (venueId === "uniswap-v3") return "v3-in-range-usd";
  if (venueId === "uniswap-v4") return "v4-liquidity-usd";
  return null;
}

export function externalComparisonFromEnvelope(identity: MarketIdentity, envelope: { market?: Record<string, unknown> | null } | null): ComparedMarket | null {
  const view = envelope?.market;
  if (!view || !identity.poolId) return null;
  const poolId = typeof view.poolId === "string" ? view.poolId : "";
  if (poolId.toLowerCase() !== identity.poolId) return null;
  const complete = view.metricsCoverage === "complete";
  return comparedFromValues(identity, {
    pairLabel: typeof view.pair === "string" ? view.pair : identity.pairLabel,
    priceUsd: metric(view.priceUsd),
    liquidityUsd: metric(view.liquidityUsd),
    volume24hUsd: complete ? metric(view.volume24hUsd) : null,
    trades: complete && typeof view.trades24h === "number" ? view.trades24h : null,
    lifetimeTrades: typeof view.tradeCount === "number" ? view.tradeCount : null,
    createdAt: typeof view.createdAt === "string" ? view.createdAt : null,
    liquidityBasis: liquidityBasisForVenue(identity.venueId),
    incomplete: !complete,
    asOf: typeof view.metricsAsOf === "string" ? view.metricsAsOf : null,
    source: "discovery-index",
  });
}

export async function loadNativeComparison(pairId: string, previewHost: string): Promise<NativeLoad | null> {
  const source = nativeComparisonSource();
  if (source === "hosted-refused") return null;
  if (source === "hosted-native") {
    const body = await readNativeJson(`/api/markets/${pairId}`, previewHost);
    return body ? nativeFromUnknown(pairId, body) : null;
  }
  const detail = await serviceGetMarket(pairId);
  if (!detail) return null;
  return nativeFromUnknown(pairId, detail);
}

export async function loadExternalComparison(identity: MarketIdentity): Promise<ComparedMarket | null> {
  if (!identity.poolId) return null;
  const market = await getDiscoveryMarket(identity.chainId, identity.venueId, identity.poolId);
  if (!market) return null;
  return externalComparisonFromEnvelope(identity, market as { market?: Record<string, unknown> | null });
}

function nativeFromUnknown(pairId: string, body: unknown): NativeLoad | null {
  if (!body || typeof body !== "object") return null;
  const record = body as { market?: Record<string, unknown> };
  const market = record.market ?? (body as Record<string, unknown>);
  const found = typeof market.pairId === "string" ? market.pairId.toLowerCase() : "";
  if (found && found !== pairId.toLowerCase()) return null;
  const base = market.base && typeof market.base === "object" ? market.base as { symbol?: string } : {};
  const quote = market.quote && typeof market.quote === "object" ? market.quote as { symbol?: string } : {};
  const label = base.symbol && quote.symbol ? `${base.symbol}/${quote.symbol}` : null;
  const identity: MarketIdentity = {
    kind: "native",
    chainId: 46630,
    chainLabel: "Robinhood Chain Testnet · 46630",
    venueId: "pairfi-native",
    venueLabel: "DEXOMO",
    marketKey: `46630:pairfi-native:${pairId.toLowerCase()}`,
    pairId: pairId.toLowerCase(),
    poolId: null,
    protocol: "PAIRFI",
    execution: "pairfi-native",
    pairLabel: label,
  };
  return {
    detail: body,
    compared: comparedFromValues(identity, {
      pairLabel: label,
      priceUsd: metric(market.priceUsd),
      change24h: metric(market.change24h),
      relative24h: metric(market.relative24h),
      liquidityUsd: metric(market.liquidityUsd),
      volume24hUsd: metric(market.volume24hUsd),
      trades: typeof market.tx24h === "number" ? market.tx24h : null,
      lifetimeTrades: typeof market.tradeCount === "number" ? market.tradeCount : null,
      createdAt: typeof market.createdAt === "string" ? market.createdAt : null,
      liquidityBasis: "pairfi-reserves",
      incomplete: market.change24h == null || market.liquidityUsd == null,
      asOf: typeof market.lastTradeAt === "string" ? market.lastTradeAt : null,
      source: "pairfi",
    }),
  };
}

function metric(value: unknown): string | number | null {
  if (typeof value === "string" || typeof value === "number") return value;
  return null;
}
