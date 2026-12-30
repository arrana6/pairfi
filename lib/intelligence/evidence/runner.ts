import type { ActivitySnapshot, GatePolicy, InvestigationReport, MarketEvidenceSource, MarketKey } from "./types";
import { assessIndexerHealth, DEFAULT_POLICY } from "./health";
import { validateEvidenceConsistency, validateSnapshot } from "./verify";
import { deriveActivity } from "./analysis";

export function investigateSnapshot(
  snapshot: ActivitySnapshot,
  nowMs: number,
  policy: Readonly<GatePolicy> = DEFAULT_POLICY,
): InvestigationReport {
  const health = assessIndexerHealth(snapshot.market, snapshot.checkpoint, nowMs, policy);
  const base = {
    schemaVersion: "pairfi.evidence.v0.1" as const,
    market: snapshot.market,
    generatedAtMs: nowMs,
    health,
    executionAllowed: false as const,
  };
  const reasons = [...health.reasons];
  if (health.status !== "HEALTHY") reasons.unshift(`Freshness gate failed: ${health.status}`);
  try {
    validateSnapshot(snapshot, nowMs, policy);
  } catch (error) {
    reasons.push(`Invalid source data: ${error instanceof Error ? error.message : "unknown validation failure"}`);
  }
  reasons.push(...validateEvidenceConsistency(snapshot));
  if (reasons.length > 0) return { ...base, status: "BLOCKED", evidence: [], findings: [], warnings: reasons };
  const result = deriveActivity(snapshot);
  const ids = new Set(result.evidence.map((record) => record.id));
  if (result.findings.some((finding) => finding.evidenceIds.some((id) => !ids.has(id)))) {
    return { ...base, status: "BLOCKED", evidence: [], findings: [], warnings: ["Internal evidence reference integrity failure"] };
  }
  return { ...base, status: "COMPLETED", ...result, warnings: [] };
}

export async function investigateMarket(
  market: MarketKey,
  provider: MarketEvidenceSource,
  nowMs: number = Date.now(),
  policy: Readonly<GatePolicy> = DEFAULT_POLICY,
): Promise<InvestigationReport> {
  try {
    const snapshot = await provider.getActivitySnapshot(market, nowMs);
    if (
      snapshot.market.chainId !== market.chainId ||
      snapshot.market.venueId !== market.venueId ||
      snapshot.market.poolId.toLowerCase() !== market.poolId.toLowerCase()
    ) {
      throw new Error("Provider returned a different market");
    }
    return investigateSnapshot(snapshot, nowMs, policy);
  } catch (error) {
    const health = assessIndexerHealth(market, null, nowMs, policy);
    return {
      schemaVersion: "pairfi.evidence.v0.1",
      market,
      generatedAtMs: nowMs,
      status: "BLOCKED",
      health,
      evidence: [],
      findings: [],
      executionAllowed: false,
      warnings: [`Evidence provider failed: ${error instanceof Error ? error.message : "unknown error"}`],
    };
  }
}
