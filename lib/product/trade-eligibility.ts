export type LiquidityEvidence = "trusted-current" | "historical" | "unknown" | "unavailable";

/**
 * Indexed liquidity is historical. A live label without a freshness proof stays unknown.
 * Trusted-current is not inferred from a number alone.
 */
export function tradeLiquidityEvidence(market: {
  liquidityUsd?: string | null;
  dataSource?: "indexer" | "live" | null;
}): LiquidityEvidence {
  if (market.liquidityUsd == null || market.liquidityUsd === "") return "unavailable";
  if (market.dataSource === "indexer") return "historical";
  return "unknown";
}

export function tradingEligibility(evidence: LiquidityEvidence): { eligible: false; reason: string } {
  if (evidence === "trusted-current") {
    return { eligible: false, reason: "Trusted current liquidity is not wired to a swap on this shell. Trading stays off." };
  }
  if (evidence === "historical") {
    return { eligible: false, reason: "Liquidity on file is historical indexed data, not trusted current evidence. Trading stays off." };
  }
  if (evidence === "unavailable") {
    return { eligible: false, reason: "Liquidity is not reported. Trading stays off until trusted current evidence exists." };
  }
  return { eligible: false, reason: "Liquidity evidence is unknown. Trading stays off." };
}
