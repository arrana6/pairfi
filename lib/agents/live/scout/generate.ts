import { isSelfPair } from "@/lib/agents/asset-identity";
import { unreadPairSymbol, type AgentSuggestion, type ConfidenceLabel, type PairCategory } from "@/lib/agents/live/types";
import type { TrendResult } from "@/lib/agents/live/trends/provider";
import { hasMeasurableActivity, type NativePairSignal, type QuoteCandidate } from "@/lib/agents/live/scout/signals";

export const SUGGESTION_TTL_MS = 24 * 60 * 60 * 1000;
const STALE_TRADE_MS = 7 * 24 * 60 * 60 * 1000;
const STOCK_TYPES = new Set(["STOCK_TOKEN", "ETF", "RWA"]);

export type ScoutGenerationInput = {
  now: Date;
  pairs: NativePairSignal[];
  quotes: QuoteCandidate[];
  trends: TrendResult;
  limit?: number;
};

export type ScoutGenerationResult = {
  suggestions: AgentSuggestion[];
  notes: string[];
};

export function generatePairScoutSuggestions(input: ScoutGenerationInput): ScoutGenerationResult {
  const notes: string[] = [];
  if (!input.trends.available) notes.push(input.trends.reason);
  const usableQuotes = input.quotes.filter((quote) => quote.status === "ACTIVE" && quote.oracleStatus === "HEALTHY");
  if (!usableQuotes.length) notes.push("No healthy active quote is available for a new pair.");

  const byBase = new Map<string, NativePairSignal[]>();
  for (const pair of input.pairs) {
    const base = pair.baseToken.toLowerCase();
    const rows = byBase.get(base) ?? [];
    rows.push(pair);
    byBase.set(base, rows);
  }

  const suggestions: AgentSuggestion[] = [];
  for (const rows of byBase.values()) {
    const primary = rows.find((pair) => pair.isPrimary);
    if (!primary || !hasMeasurableActivity(primary)) continue;
    const taken = new Set(rows.map((pair) => pair.quoteAsset.toLowerCase()));
    for (const quote of usableQuotes) {
      const quoteAddress = quote.address.toLowerCase();
      if (taken.has(quoteAddress) || isSelfPair({ baseToken: primary.baseToken, quoteAsset: quoteAddress })) continue;
      suggestions.push(buildSuggestion(primary, quote, input.trends, input.now));
    }
  }

  suggestions.sort((a, b) => b.score - a.score || a.baseSymbol.localeCompare(b.baseSymbol));
  return { suggestions: suggestions.slice(0, input.limit ?? 12), notes };
}

function buildSuggestion(primary: NativePairSignal, quote: QuoteCandidate, trends: TrendResult, now: Date): AgentSuggestion {
  const stale = isStale(primary.lastTradeAt, now);
  const trend = trends.available
    ? trends.signals.find((signal) => signal.symbol.toLowerCase() === primary.baseSymbol.toLowerCase()) ?? null
    : null;
  const confidence = scoreConfidence(primary, Boolean(trend?.summary), stale);
  const graduated = primary.status === "GRADUATED";
  const rationale = rationaleFor(primary, quote, trend?.summary ?? null, stale);
  const createdAt = now.toISOString();
  return {
    id: `scout:${primary.baseToken.toLowerCase()}:${quote.address.toLowerCase()}`,
    agentType: "PAIR_SCOUT",
    baseToken: primary.baseToken.toLowerCase(),
    baseSymbol: unreadPairSymbol(primary.baseSymbol),
    quoteAsset: quote.address.toLowerCase(),
    quoteSymbol: unreadPairSymbol(quote.symbol),
    category: categoryFor(quote.type),
    score: confidence.score,
    confidence: confidence.score,
    confidenceLabel: confidence.label,
    rationale,
    signalData: {
      native: {
        pairId: primary.pairId,
        status: primary.status,
        volume24hUsd: primary.volume24hUsd,
        tradeCount: primary.tradeCount,
        buyCount: primary.buyCount,
        sellCount: primary.sellCount,
        priceUsd: primary.priceUsd,
        launchPriceUsd: primary.launchPriceUsd,
        lastTradeAt: primary.lastTradeAt,
      },
      volumeChange: null,
      volumeChangeReason: "Indexer snapshot has no prior volume baseline, so Pair Scout does not claim a volume spike.",
      external: trends.available
        ? { available: true, provider: trends.provider, match: trend }
        : { available: false, provider: trends.provider, reason: trends.reason },
      stale,
    },
    status: graduated ? "SUGGESTED" : "NOT_ELIGIBLE",
    eligibility: graduated ? "Eligible now" : "Not eligible yet",
    eligibilityReason: graduated ? null : "Primary market must graduate before a secondary pair can be added.",
    creator: primary.creator.toLowerCase(),
    pairId: primary.pairId,
    createdAt,
    expiresAt: new Date(now.getTime() + SUGGESTION_TTL_MS).toISOString(),
  };
}

function rationaleFor(primary: NativePairSignal, quote: QuoteCandidate, trendSummary: string | null, stale: boolean): string[] {
  const lines = [`Potential secondary pair for the existing ${unreadPairSymbol(primary.baseSymbol)} token.`];
  if (primary.volume24hUsd != null && Number(primary.volume24hUsd) > 0) {
    lines.push(`DEXOMO 24h volume is ${primary.volume24hUsd} USD.`);
  }
  if (primary.tradeCount != null && primary.tradeCount > 0) lines.push(`${primary.tradeCount} indexed trades on the primary pair.`);
  if (primary.buyCount != null && primary.sellCount != null) {
    lines.push(`${primary.buyCount} buys and ${primary.sellCount} sells are indexed.`);
  }
  if (primary.priceUsd != null && primary.launchPriceUsd != null && primary.priceUsd !== primary.launchPriceUsd) {
    lines.push(`Indexed price moved from the launch price ${primary.launchPriceUsd} to ${primary.priceUsd}.`);
  }
  if (trendSummary) lines.push(trendSummary);
  lines.push(`${unreadPairSymbol(quote.symbol)} is an active DEXOMO quote with a healthy oracle.`);
  if (stale) lines.push("Latest indexed trade is older than 7 days.");
  return lines;
}

function scoreConfidence(primary: NativePairSignal, externalMatched: boolean, stale: boolean): { score: number; label: ConfidenceLabel } {
  let score = 0;
  if ((primary.tradeCount ?? 0) > 0) score += 25;
  if ((primary.tradeCount ?? 0) >= 10) score += 20;
  if (primary.volume24hUsd != null && Number(primary.volume24hUsd) > 0) score += 25;
  if ((primary.buyCount ?? 0) + (primary.sellCount ?? 0) > 0) score += 10;
  if (externalMatched) score += 20;
  if (stale) score = Math.min(score, 39);
  const label: ConfidenceLabel = score >= 70 ? "high" : score >= 40 ? "medium" : "low";
  return { score, label };
}

function categoryFor(type: string): PairCategory {
  return STOCK_TYPES.has(type) ? "stock_related" : "other";
}

function isStale(lastTradeAt: string | null, now: Date): boolean {
  if (!lastTradeAt) return false;
  const at = Date.parse(lastTradeAt);
  if (Number.isNaN(at)) return false;
  return now.getTime() - at > STALE_TRADE_MS;
}
