import type { ActivitySnapshot, EvidenceRecord, Finding, IntelligenceReport, IntelligenceSource, MarketKey } from "./types";
import { assessIndexerHealth, DEFAULT_POLICY } from "./health";
import { investigateSnapshot } from "./runner";
import { investigateChart } from "./chart";
import { investigateLiquidity } from "./liquidity";
import { investigateWallets } from "./wallet";
import { investigateTokenRisk } from "./token-risk";
import { investigateMetrics } from "./metrics";
import { applyContradictions, auditFindings, detectContradictoryObservations, rejectUnsupportedClaims } from "./claims";
import { isValidMarket } from "./verify";

const LIMITATIONS = [
  "This investigation is research-only. It cannot sign, trade, or change a wallet.",
  "Quote-token amounts are not dollars unless a separate validated price path says so. This report does not add that path.",
  "Reachable data is not treated as current data.",
];

function gateEvidence(reportMarket: MarketKey, snapshot: ActivitySnapshot): EvidenceRecord[] {
  if (!snapshot.checkpoint) return [];
  const records: EvidenceRecord[] = [
    {
      id: `checkpoint:${snapshot.market.chainId}:${snapshot.market.venueId}:${snapshot.checkpoint.lastIndexedBlock}`,
      category: "indexer-checkpoint",
      market: reportMarket,
      observedAtMs: snapshot.checkpoint.checkpointUpdatedAtMs,
      source: { chainId: snapshot.checkpoint.chainId, blockNumber: snapshot.checkpoint.lastIndexedBlock, name: "DiscoveryIndexerState.lastBlock" },
      description: "Indexer checkpoint used for freshness. Its own safeBlock field is not the independent chain head.",
      data: { lastIndexedBlock: snapshot.checkpoint.lastIndexedBlock, updatedAtMs: snapshot.checkpoint.checkpointUpdatedAtMs },
    },
  ];
  if (snapshot.checkpoint.safeHeadBlock !== null && snapshot.checkpoint.safeHeadObservedAtMs !== null) {
    records.push({
      id: `head:${snapshot.market.chainId}:${snapshot.checkpoint.safeHeadBlock}:${snapshot.checkpoint.safeHeadObservedAtMs}`,
      category: "chain-head",
      market: reportMarket,
      observedAtMs: snapshot.checkpoint.safeHeadObservedAtMs,
      source: { chainId: snapshot.checkpoint.chainId, blockNumber: snapshot.checkpoint.safeHeadBlock, name: "independent-safe-head" },
      description: "Independently sampled safe head. A reachable endpoint alone does not make this sample current.",
      data: { safeHeadBlock: snapshot.checkpoint.safeHeadBlock, observedAtMs: snapshot.checkpoint.safeHeadObservedAtMs },
    });
  }
  return records;
}

function summaryFor(findings: Finding[], blocked: string[]): string {
  if (findings.length === 0) return blocked.length > 0 ? `No verified market finding. ${blocked[0]}` : "No verified market finding.";
  return findings.map((finding) => finding.statement).join(" ");
}

function emptyActivity(market: MarketKey, nowMs: number, warning: string): IntelligenceReport["activity"] {
  return {
    schemaVersion: "pairfi.evidence.v0.1",
    market,
    generatedAtMs: nowMs,
    status: "BLOCKED",
    health: assessIndexerHealth(market, null, nowMs),
    evidence: [],
    findings: [],
    warnings: [warning],
    executionAllowed: false,
  };
}

export async function orchestrateInvestigation(input: {
  id: string;
  ownerId: string;
  market: MarketKey;
  nowMs: number;
  windowMs: number;
  source: IntelligenceSource;
  persistence: IntelligenceReport["persistence"];
  proofProgress?: IntelligenceReport["proofProgress"];
}): Promise<IntelligenceReport> {
  const stages: IntelligenceReport["stages"] = [];
  const fail = (warning: string, status: IntelligenceReport["status"] = "BLOCKED"): IntelligenceReport => ({
    schemaVersion: "pairfi.intelligence.v1",
    id: input.id,
    ownerId: input.ownerId,
    market: input.market,
    generatedAtMs: input.nowMs,
    status,
    executionAllowed: false,
    researchOnly: true,
    window: {
      current: { startMs: input.nowMs - input.windowMs, endMs: input.nowMs, coverage: "unknown" },
      previous: { startMs: input.nowMs - input.windowMs * 2, endMs: input.nowMs - input.windowMs, coverage: "unknown" },
    },
    stages,
    health: assessIndexerHealth(input.market, null, input.nowMs),
    summary: warning,
    sections: { priceAndVolume: [], liquidity: [], wallets: [], tokenRisk: [] },
    positiveObservations: [],
    negativeObservations: [warning],
    contradictions: [],
    evidence: [],
    dataQuality: { indexerStatus: "UNKNOWN", checkpointAgeMs: null, lagBlocks: null, swapCoverage: "unknown", historyGap: false, notes: [warning] },
    confidence: "none",
    limitations: LIMITATIONS,
    monitoringSuggestions: [{ kind: "indexer-not-healthy", thresholdBps: null, statement: "Run this investigation again after the indexer checkpoint and an independent safe head are both current." }],
    persistence: input.persistence,
    activity: emptyActivity(input.market, input.nowMs, warning),
  });

  if (!isValidMarket(input.market) || !Number.isSafeInteger(input.windowMs) || input.windowMs < 5 * 60_000 || input.windowMs > 2 * 60 * 60_000) {
    stages.push({ name: "validate-market", status: "failed", detail: "Market identity or time window is invalid." });
    return fail("Unsupported or invalid market identity or time window.");
  }
  stages.push({ name: "validate-market", status: "ok", detail: "Market identity and time window are structurally valid." });

  let bundle;
  try {
    bundle = await input.source.getBundle(input.market, input.nowMs, input.windowMs, input.proofProgress ?? null);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Evidence source failed";
    stages.push({ name: "collect-observations", status: "failed", detail: message });
    return fail(`Evidence provider failed: ${message}`, "FAILED");
  }
  const snapshot = bundle.snapshot;
  if (snapshot.market.poolId.toLowerCase() !== input.market.poolId.toLowerCase() || snapshot.current.endMs - snapshot.current.startMs !== input.windowMs) {
    stages.push({ name: "collect-observations", status: "failed", detail: "Source returned a different market or window." });
    return fail("Evidence provider failed: Provider returned a different market or window.");
  }
  stages.push({ name: "collect-observations", status: "ok", detail: bundle.sourceNotes.join(" ") || "Observations collected." });
  if (bundle.proofProgress) {
    stages.push({
      name: "verify-proofs",
      status: bundle.proofProgress.done && bundle.proofProgress.invalidated === 0 ? "ok" : "blocked",
      detail: bundle.proofProgress.done
        ? `Verified ${bundle.proofProgress.verified} swap proofs.`
        : `Verified ${bundle.proofProgress.verified} swap proofs. ${bundle.proofProgress.remaining} remain. The window is not verified.`,
    });
  }

  const activity = investigateSnapshot(snapshot, input.nowMs, DEFAULT_POLICY);
  stages.push({
    name: "freshness",
    status: activity.health.status === "HEALTHY" ? "ok" : "blocked",
    detail: activity.health.status === "HEALTHY" ? "Indexer checkpoint and safe head are current." : activity.health.reasons.join(" "),
  });
  const fresh = activity.health.status === "HEALTHY";
  if (!fresh) stages.push({ name: "specialists", status: "skipped", detail: "Specialists were skipped because freshness is not HEALTHY." });

  const chart = fresh ? investigateChart(bundle.chart) : { evidence: [], findings: [] };
  const metricResult = fresh ? investigateMetrics(bundle.metrics) : { evidence: [], findings: [] };
  const liquidity = fresh ? investigateLiquidity(input.market, bundle.liquidity) : { evidence: [], findings: [] };
  const wallets = fresh ? investigateWallets(bundle.wallets) : { evidence: [], findings: [] };
  const tokenRisk = fresh ? investigateTokenRisk(bundle.tokenRisk) : { evidence: [], findings: [] };
  if (fresh) {
    stages.push({
      name: "specialists",
      status: "ok",
      detail: "Chart, liquidity, wallet, token, and metric investigators ran against supplied observations.",
    });
  }

  let findings = rejectUnsupportedClaims([...activity.findings, ...chart.findings, ...metricResult.findings, ...liquidity.findings, ...wallets.findings, ...tokenRisk.findings]);
  const calculationError = activity.status === "COMPLETED" ? auditFindings(snapshot, findings) : null;
  if (calculationError) {
    stages.push({ name: "verify", status: "blocked", detail: calculationError });
    return fail(calculationError);
  }
  const evidence = [...gateEvidence(input.market, snapshot), ...(activity.status === "COMPLETED" ? activity.evidence : []), ...chart.evidence, ...metricResult.evidence, ...liquidity.evidence, ...wallets.evidence, ...tokenRisk.evidence];
  const contradictions = detectContradictoryObservations(evidence);
  findings = applyContradictions(findings, contradictions);
  const ids = new Set(evidence.map((record) => record.id));
  findings = findings.map((finding) => {
    if (finding.status === "VERIFIED" && finding.evidenceIds.some((id) => !ids.has(id))) {
      return { ...finding, status: "REJECTED" as const, classification: "rejected" as const, statement: "This finding was rejected because an evidence reference is missing." };
    }
    return finding;
  });
  stages.push({ name: "verify", status: findings.some((finding) => finding.status === "REJECTED") || contradictions.length > 0 ? "blocked" : "ok", detail: contradictions.map((item) => item.description).join(" ") || "Evidence references and calculations were checked." });

  const verified = findings.filter((finding) => finding.status === "VERIFIED");
  const negative = [
    ...activity.warnings,
    ...findings.filter((finding) => finding.status !== "VERIFIED").map((finding) => finding.statement),
    ...bundle.sourceNotes,
  ];
  const sections = {
    priceAndVolume: findings.filter((finding) => finding.kind === "swap-activity" || finding.kind === "quote-volume-change" || finding.kind === "price-window" || finding.kind === "metric-bucket-volume"),
    liquidity: findings.filter((finding) => finding.kind === "liquidity-reserves" || finding.kind === "liquidity-units"),
    wallets: findings.filter((finding) => finding.kind === "wallet-attribution"),
    tokenRisk: findings.filter((finding) => finding.kind === "token-privilege"),
  };
  const status = verified.length > 0 ? "COMPLETED" : "BLOCKED";
  stages.push({ name: "assemble", status: status === "COMPLETED" ? "ok" : "blocked", detail: status === "COMPLETED" ? "At least one finding is verified." : "No finding remained verified." });
  const confidence = verified.length === 0 ? "none" : contradictions.length > 0 || findings.some((finding) => finding.status !== "VERIFIED") || activity.status !== "COMPLETED" ? "limited" : "high";
  return {
    schemaVersion: "pairfi.intelligence.v1",
    id: input.id,
    ownerId: input.ownerId,
    market: input.market,
    generatedAtMs: input.nowMs,
    status,
    executionAllowed: false,
    researchOnly: true,
    window: { current: snapshot.current, previous: snapshot.previous },
    stages,
    health: activity.health,
    summary: summaryFor(verified, negative),
    sections,
    positiveObservations: verified.map((finding) => finding.statement),
    negativeObservations: negative,
    contradictions,
    evidence,
    dataQuality: {
      indexerStatus: activity.health.status,
      checkpointAgeMs: activity.health.checkpointAgeMs,
      lagBlocks: activity.health.lagBlocks,
      swapCoverage: snapshot.current.coverage,
      historyGap: snapshot.hasHistoryGap,
      notes: bundle.sourceNotes,
    },
    confidence,
    limitations: LIMITATIONS,
    monitoringSuggestions: [
      { kind: "indexer-not-healthy", thresholdBps: null, statement: "Record a new investigation when indexer status leaves HEALTHY." },
      ...(verified.some((finding) => finding.kind === "quote-volume-change")
        ? [{ kind: "quote-volume-change-bps" as const, thresholdBps: 10_000, statement: "Compare a later equal window if the absolute quote-volume change exceeds 10000 basis points." }]
        : []),
    ],
    persistence: input.persistence,
    activity,
    proofProgress: bundle.proofProgress,
  };
}
