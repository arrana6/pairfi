import type { Market, RelativePerformance } from "@/lib/api/types";

/**
 * DEXOMO relative performance: token return − quote asset return.
 *
 * Keep this module the only place the frontend derives the third number.
 * Prefer API/indexer values (`relative24h`, `RelativePerformance.relativeReturn`)
 * when present. The local fallback exists for preview/demo payloads that already
 * include token and quote returns but omit the residual.
 */
export type RelativeLegs = {
  tokenReturn: number | null;
  quoteReturn: number | null;
  relativeReturn: number | null;
};

export function subtractReturns(tokenReturn: number | null, quoteReturn: number | null): number | null {
  if (tokenReturn === null || quoteReturn === null) return null;
  if (!Number.isFinite(tokenReturn) || !Number.isFinite(quoteReturn)) return null;
  return tokenReturn - quoteReturn;
}

export function resolveRelative(legs: {
  tokenReturn: number | null;
  quoteReturn: number | null;
  relativeReturn?: number | null;
}): RelativeLegs {
  const relativeReturn = legs.relativeReturn ?? subtractReturns(legs.tokenReturn, legs.quoteReturn);
  return {
    tokenReturn: legs.tokenReturn,
    quoteReturn: legs.quoteReturn,
    relativeReturn,
  };
}

export function relativeFromMarket(market: Pick<Market, "change24h" | "quoteChange24h" | "relative24h">): RelativeLegs {
  return resolveRelative({
    tokenReturn: market.change24h,
    quoteReturn: market.quoteChange24h,
    relativeReturn: market.relative24h,
  });
}

export function relativeFromPerformance(perf: Pick<RelativePerformance, "tokenReturn" | "quoteReturn" | "relativeReturn">): RelativeLegs {
  return resolveRelative({
    tokenReturn: perf.tokenReturn,
    quoteReturn: perf.quoteReturn,
    relativeReturn: perf.relativeReturn,
  });
}

export const RELATIVE_FORMULA = "Token Return − Quote Asset Return = Relative Performance";
