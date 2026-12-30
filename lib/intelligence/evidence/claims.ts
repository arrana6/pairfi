import type { ActivitySnapshot, Contradiction, EvidenceRecord, Finding } from "./types";
import { auditActivityCalculations } from "./analysis";

const UNSUPPORTED = [
  /whale/i,
  /insider/i,
  /coordinated/i,
  /\bTVL\b/i,
  /dollar volume/i,
  /usd volume/i,
  /price target/i,
  /will (rise|fall|pump)/i,
  /buy now/i,
  /sell now/i,
];

export function rejectUnsupportedClaims(findings: Finding[]): Finding[] {
  return findings.map((finding) => {
    if (finding.status !== "VERIFIED") return finding;
    if (!UNSUPPORTED.some((pattern) => pattern.test(finding.statement))) return finding;
    return {
      ...finding,
      status: "REJECTED",
      classification: "rejected",
      statement: "This finding was rejected because the evidence does not support the interpretation.",
      limitations: [...finding.limitations, "Unsupported factual language was removed."],
    };
  });
}

export function detectContradictoryObservations(records: EvidenceRecord[]): Contradiction[] {
  const grouped = new Map<string, string>();
  const contradictions: Contradiction[] = [];
  for (const record of records) {
    const signature = JSON.stringify(record.data);
    const previous = grouped.get(record.id);
    if (previous && previous !== signature) {
      contradictions.push({ description: `Evidence ${record.id} was observed with conflicting values.`, evidenceIds: [record.id] });
    }
    grouped.set(record.id, signature);
  }
  return contradictions;
}

export function auditFindings(snapshot: ActivitySnapshot | null, findings: Finding[]): string | null {
  const activity = findings.filter((finding) => finding.kind === "swap-activity" || finding.kind === "quote-volume-change");
  if (!snapshot || activity.length === 0) return null;
  return auditActivityCalculations(snapshot, activity);
}

export function applyContradictions(findings: Finding[], contradictions: Contradiction[]): Finding[] {
  if (contradictions.length === 0) return findings;
  const implicated = new Set(contradictions.flatMap((item) => item.evidenceIds));
  return findings.map((finding) => {
    if (finding.status !== "VERIFIED" || !finding.evidenceIds.some((id) => implicated.has(id))) return finding;
    return {
      ...finding,
      status: "WITHHELD" as const,
      classification: "unavailable" as const,
      limitations: [...finding.limitations, "Withheld because a related observation conflicted."],
    };
  });
}
