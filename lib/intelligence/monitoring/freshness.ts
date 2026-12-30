import type { IntelligenceReport } from "../evidence/types";

export interface FreshnessCoverageAssessment {
  freshnessOk: boolean;
  coverageOk: boolean;
  reasons: string[];
}

/** Honest gates: incomplete coverage or unhealthy indexer is not treated as a confirmed market fact. */
export function assessEvidenceFreshnessAndCoverage(report: IntelligenceReport): FreshnessCoverageAssessment {
  const reasons: string[] = [];
  const freshnessOk = report.health.status === "HEALTHY";
  if (!freshnessOk) reasons.push(`Indexer freshness is ${report.health.status}.`);

  const coverage = report.dataQuality.swapCoverage;
  const proofDone = report.proofProgress?.done !== false;
  const proofClean = (report.proofProgress?.invalidated ?? 0) === 0;
  const coverageOk = coverage === "complete" && proofDone && proofClean && !report.dataQuality.historyGap;
  if (coverage !== "complete") reasons.push(`Swap coverage is ${coverage}, not complete.`);
  if (!proofDone) reasons.push("Proof progress is incomplete.");
  if (!proofClean) reasons.push("Stored proofs include invalidated entries.");
  if (report.dataQuality.historyGap) reasons.push("History gap is present or unresolved.");

  return { freshnessOk, coverageOk, reasons };
}
