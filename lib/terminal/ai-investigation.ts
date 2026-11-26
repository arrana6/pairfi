import { coerceTerminalChartInterval } from "@/lib/discovery/terminal-chart";
import type { EvidenceRecord, Finding, IntelligenceReport } from "@/lib/intelligence/evidence/types";

const FIVE_MINUTES = 5 * 60_000;
const ONE_HOUR = 60 * 60_000;

export type InvestigationWindowChoice =
  | { windowMs: number; label: string }
  | { windowMs: null; label: string; reason: string };

/** Match the chart interval the user is looking at. Intervals longer than two hours are refused by the API. */
export function investigationWindowForChart(timeframe: string | null): InvestigationWindowChoice {
  const interval = coerceTerminalChartInterval(timeframe);
  if (interval === "5m") return { windowMs: FIVE_MINUTES, label: "5m" };
  if (interval === "1h") return { windowMs: ONE_HOUR, label: "1h" };
  return {
    windowMs: null,
    label: interval,
    reason: `${interval} is outside the investigation window of 5 minutes through 2 hours.`,
  };
}

export function isIntelligenceReport(value: unknown): value is IntelligenceReport {
  if (!value || typeof value !== "object") return false;
  const report = value as IntelligenceReport;
  return (
    report.schemaVersion === "pairfi.intelligence.v1" &&
    (report.status === "COMPLETED" || report.status === "BLOCKED" || report.status === "FAILED") &&
    report.executionAllowed === false &&
    report.researchOnly === true &&
    typeof report.id === "string" &&
    typeof report.summary === "string" &&
    typeof report.generatedAtMs === "number" &&
    typeof report.confidence === "string" &&
    Array.isArray(report.stages) &&
    Array.isArray(report.limitations) &&
    Array.isArray(report.evidence) &&
    Array.isArray(report.contradictions) &&
    report.market?.chainId === 4663 &&
    typeof report.window?.current?.startMs === "number" &&
    typeof report.window?.current?.endMs === "number" &&
    typeof report.dataQuality?.indexerStatus === "string" &&
    typeof report.dataQuality?.swapCoverage === "string" &&
    Array.isArray(report.sections?.priceAndVolume) &&
    Array.isArray(report.sections?.liquidity) &&
    Array.isArray(report.sections?.wallets) &&
    Array.isArray(report.sections?.tokenRisk)
  );
}

export function needsProofResume(report: IntelligenceReport): boolean {
  const progress = report.proofProgress;
  return Boolean(progress && progress.done === false && progress.invalidated === 0 && report.status !== "FAILED");
}

export function reportFindings(report: IntelligenceReport): Finding[] {
  return [
    ...report.sections.priceAndVolume,
    ...report.sections.liquidity,
    ...report.sections.wallets,
    ...report.sections.tokenRisk,
  ];
}

export function evidenceTxReferences(evidence: EvidenceRecord[]): Array<{ id: string; txHash: string; blockNumber: number | null; description: string }> {
  const seen = new Set<string>();
  const refs: Array<{ id: string; txHash: string; blockNumber: number | null; description: string }> = [];
  for (const record of evidence) {
    const txHash = record.source.txHash;
    if (!txHash || seen.has(txHash)) continue;
    seen.add(txHash);
    refs.push({
      id: record.id,
      txHash,
      blockNumber: typeof record.source.blockNumber === "number" ? record.source.blockNumber : null,
      description: record.description,
    });
  }
  return refs;
}

export async function readApiError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) return body.error;
  } catch {
    // The status line below is the service response we can show.
  }
  return `Investigation service returned ${response.status}.`;
}
