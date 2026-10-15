import { agentsPreviewHost } from "@/lib/agents/live/service";
import { parseReportRequest, ReportError, type ReportRequest } from "@/lib/intel/report-contract";
import { validateLegacyDyorReport, type LegacyDyorReport } from "@/lib/intel/legacy-dyor-contract";
import { loadApiMarketCatalog } from "./report-sources";

/** Accepted legacy shape, using the same chain-validated API sources as ask-v1. No DB or response cache. */
export async function buildAgentsDyorReport(input: { chainId: number; token: string; request?: ReportRequest }) {
  const request = input.request ?? parseReportRequest(String(input.chainId), input.token, new URLSearchParams());
  let catalog;
  try {
    catalog = await loadApiMarketCatalog({ ...request, venue: request.venue ?? undefined, poolId: request.poolId ?? undefined,
      previewHost: agentsPreviewHost.getStore() ?? "", signal: AbortSignal.timeout(10_500) });
  } catch (error) {
    // Legacy represented ordinary source outages as a successful unavailable report.
    // Identity, malformed upstream and exact-market absence remain explicit errors.
    if (!(error instanceof ReportError) || error.code !== "SOURCE_UNAVAILABLE") throw error;
  }
  const pools = catalog?.pools ?? [];
  const native = request.chainId === 46630;
  const label = native ? "PairFi native" : "Discovery";
  const reason = catalog ? `No ${label} market was observed for this token.` : `${label} API is unavailable.`;
  const identity = pools.find(pool => pool.baseToken === request.token) ?? pools[0];
  const symbol = identity ? identity.baseToken === request.token ? identity.baseSymbol : identity.quoteSymbol : null;
  // Native counts are lifetime; Discovery exposes 24h counts only with coverage.
  // Never sum missing operands as zero, or silently reverse quote-side direction.
  const countsUsable = native || pools.every(pool => pool.metadata?.metricsCoverage === "complete");
  const trades = countsUsable ? sum(pools.map(pool => pool.trades)) : null;
  const sideCount = (side: "buyCount" | "sellCount") => countsUsable ? sum(pools.map(pool => {
    const key = pool.baseToken === request.token ? side : side === "buyCount" ? "sellCount" : "buyCount";
    return pool.metadata?.[key];
  })) : null;
  const buys = sideCount("buyCount"), sells = sideCount("sellCount");
  const volume = countsUsable ? sum(pools.map(pool => pool.volumeUsd === null ? null : Number(pool.volumeUsd))) : null;
  const activityAvailable = [trades, buys, sells, volume].some(value => value !== null);
  const unavailable = (message: string) => ({ availability: "unavailable" as const, unavailableReason: message, claims: [] });
  const report: LegacyDyorReport = {
    invented: false, chainId: request.chainId, tokenAddress: request.token, generatedAt: new Date().toISOString(),
    source: catalog ? native ? "pairfi-native" : "pairfi-discovery" : "unavailable",
    tokenIdentity: { name: null, symbol: symbol || null, availability: identity ? "available" : "unavailable",
      unavailableReason: identity ? undefined : reason, claims: identity ? [{ text: `${label} markets list ${symbol || "this token"}.` }] : [] },
    marketSummary: { availability: pools.length ? "available" : "unavailable", unavailableReason: pools.length ? undefined : reason,
      claims: pools.length ? [{ text: `${pools.length} ${label} market${pools.length === 1 ? "" : "s"} observed.${catalog?.publicEvidence?.truncated ? " Bounded sample; not an exhaustive inventory." : ""}` }] : [], marketCount: pools.length },
    marketActivity: { availability: activityAvailable ? "available" : "unavailable",
      unavailableReason: activityAvailable ? undefined : "Complete numeric operands are unavailable for the observed markets.",
      tradeCount: native ? trades : null, swapCount: native ? null : trades, buyCount: buys, sellCount: sells,
      volume24hUsd: volume === null ? null : String(volume) },
    liquidityActivity: unavailable("Liquidity depth is not available from the legacy market summary."),
    developerActivity: unavailable(`Developer activity is not available from ${label} observations.`),
    dataAvailability: { holderConcentration: "unavailable", externalSentiment: "unavailable", suspiciousActivity: "unavailable", walletMetrics: "unavailable", markets: pools.length ? "available" : "unavailable" },
  };
  return validateLegacyDyorReport(report, request);
}

function sum(values: unknown[]): number | null {
  if (!values.length || values.some(value => typeof value !== "number" || !Number.isFinite(value) || value < 0)) return null;
  const total = (values as number[]).reduce((a, b) => a + b, 0);
  return Number.isFinite(total) ? total : null;
}
