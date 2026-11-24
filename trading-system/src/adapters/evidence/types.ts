/**
 * Read-only Evidence Engine contract.
 * The main PairFi repository does not publish this route yet. The HTTP adapter
 * calls the pending path and fails closed. The fixture adapter is explicitly labeled.
 */
export type EvidenceBundle = {
  marketId: string;
  generatedAt: string;
  source: "fixture" | "http";
  fixtureLabel: string | null;
  metrics: {
    priceUsd: string | null;
    change24h: number | null;
    volume24hUsd: string | null;
    liquidityUsd: string | null;
  };
  signals: Array<{
    id: string;
    kind: string;
    summary: string;
    strength: "low" | "medium" | "high";
    asOf: string;
  }>;
  citations: Array<{
    id: string;
    title: string;
    url: string | null;
    observedAt: string;
  }>;
  riskNotes: string[];
};

export interface EvidenceClient {
  readonly source: "fixture" | "http";
  readonly fixtureLabel: string | null;
  analyze(marketId: string, metrics: EvidenceBundle["metrics"]): Promise<EvidenceBundle>;
}
