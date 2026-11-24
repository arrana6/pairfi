import type { IntelligenceReport, MonitoringSuggestion } from "./types";

export interface FollowUpAnswer {
  investigationId: string;
  kind: "stored-evidence-lookup";
  newResearch: false;
  answered: boolean;
  statement: string;
  evidenceIds: string[];
  limitations: string[];
  executionAllowed: false;
}

const REFUSED = /whale|insider|coordinated|price target|guarantee|buy now|sell now|dollar|usd volume/i;

export function answerFollowUp(report: IntelligenceReport, question: string): FollowUpAnswer {
  const limitations = ["This lookup repeats stored findings. It is not a new investigation and does not create market facts."];
  if (question.trim().length === 0 || question.length > 500) {
    return { investigationId: report.id, kind: "stored-evidence-lookup", newResearch: false, answered: false, statement: "The question is empty or too long.", evidenceIds: [], limitations, executionAllowed: false };
  }
  if (REFUSED.test(question)) {
    return {
      investigationId: report.id,
      kind: "stored-evidence-lookup",
      newResearch: false,
      answered: false,
      statement: "The stored evidence cannot support that interpretation.",
      evidenceIds: [],
      limitations,
      executionAllowed: false,
    };
  }
  const verified = [
    ...report.sections.priceAndVolume,
    ...report.sections.liquidity,
    ...report.sections.wallets,
    ...report.sections.tokenRisk,
  ].filter((finding) => finding.status === "VERIFIED");
  const terms = question.toLowerCase();
  const matched = verified.filter((finding) => {
    if (terms.includes("volume") || terms.includes("swap")) return finding.kind === "swap-activity" || finding.kind === "quote-volume-change" || finding.kind === "metric-bucket-volume";
    if (terms.includes("price") || terms.includes("candle")) return finding.kind === "price-window";
    if (terms.includes("liquid")) return finding.kind === "liquidity-reserves" || finding.kind === "liquidity-units";
    if (terms.includes("wallet") || terms.includes("sender")) return finding.kind === "wallet-attribution";
    if (terms.includes("token") || terms.includes("risk") || terms.includes("mint")) return finding.kind === "token-privilege";
    return finding.statement.toLowerCase().includes(terms.slice(0, 80));
  });
  if (matched.length === 0) {
    return {
      investigationId: report.id,
      kind: "stored-evidence-lookup",
      newResearch: false,
      answered: false,
      statement: report.status === "BLOCKED" ? "This investigation has no verified finding to answer from." : "The stored evidence does not cover that question.",
      evidenceIds: [],
      limitations,
      executionAllowed: false,
    };
  }
  return {
    investigationId: report.id,
    kind: "stored-evidence-lookup",
    newResearch: false,
    answered: true,
    statement: matched.map((finding) => finding.statement).join(" "),
    evidenceIds: matched.flatMap((finding) => finding.evidenceIds),
    limitations,
    executionAllowed: false,
  };
}

export function evaluateMonitoringRule(
  rule: { kind: MonitoringSuggestion["kind"]; thresholdBps: number | null },
  report: IntelligenceReport,
): { triggered: boolean; reason: string; executionAllowed: false } {
  if (rule.kind === "indexer-not-healthy") {
    const triggered = report.health.status !== "HEALTHY";
    return { triggered, reason: triggered ? `Indexer status is ${report.health.status}.` : "Indexer status is HEALTHY.", executionAllowed: false };
  }
  const finding = report.sections.priceAndVolume.find((item) => item.kind === "quote-volume-change" && item.status === "VERIFIED");
  const change = finding ? Number(finding.calculations.changeBps) : null;
  const threshold = rule.thresholdBps ?? 10_000;
  if (change === null || !Number.isFinite(change)) return { triggered: false, reason: "No verified quote-volume change is stored.", executionAllowed: false };
  const triggered = Math.abs(change) >= threshold;
  return {
    triggered,
    reason: triggered ? `Absolute quote-volume change is ${change} basis points.` : `Absolute quote-volume change is below ${threshold} basis points.`,
    executionAllowed: false,
  };
}
