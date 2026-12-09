import { emptyEvidence, evidenceFromMarket } from "@/lib/dexomo/evidence";
import type { PoolEvidence } from "@/lib/dexomo/records";

/** Loads an existing market snapshot. Lookup failures become unknown evidence, never an eligible pool. */
export async function loadPairEvidence(pairId: string): Promise<PoolEvidence> {
  try {
    const { serviceGetMarket } = await import("@/lib/data/service");
    const detail = await serviceGetMarket(pairId);
    if (!detail) return emptyEvidence(pairId, "MARKET_NOT_FOUND");
    return evidenceFromMarket(detail.market, {
      generatedAt: detail.meta.generatedAt,
      sources: detail.meta.sources,
      chainId: detail.meta.chainId,
    });
  } catch {
    return emptyEvidence(pairId, "MARKET_LOOKUP_FAILED");
  }
}
