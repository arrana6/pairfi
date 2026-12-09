import type { PoolEvidence } from "@/lib/agents/paper/eligibility";

/**
 * Server-side evidence boundary.
 * The only implementation today is non-authoritative. It cannot satisfy eligibility.
 * A future trusted provider must set trust to "trusted-server" from server-owned data.
 */
export interface EvidenceProvider {
  readonly authoritative: false;
  load(poolId: string, tokenAddress: string): PoolEvidence;
}

export class FixtureEvidenceProvider implements EvidenceProvider {
  readonly authoritative = false as const;
  load(poolId: string, tokenAddress: string): PoolEvidence {
    return {
      trust: "fixture",
      poolId,
      tokenAddress,
      chainId: null,
      source: "non-authoritative-fixture",
      status: null,
      liquidityUsd: null,
      liquidityObservedAt: null,
      priceUsd: null,
      priceObservedAt: null,
      baseDecimals: null,
      indexedOnly: true,
    };
  }
}

/** Client-supplied evidence is never forwarded. Callers pass the provider result instead. */
export function discardClientEvidence(): "ignored" {
  return "ignored";
}
