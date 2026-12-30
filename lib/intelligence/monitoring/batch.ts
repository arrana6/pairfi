import { evaluateMonitoringRule } from "../evidence/follow-up";
import type { IntelligenceReport } from "../evidence/types";
import type { MonitoringRule } from "../evidence/store";
import { assertResearchSurface, intelligenceCapabilities } from "../evidence/security";
import { assessEvidenceFreshnessAndCoverage } from "./freshness";
import type { EvaluationStore, MonitoringEvaluationRecord } from "./evaluations";

export interface BatchRuleLoader {
  getRule(ownerId: string, ruleId: string): Promise<MonitoringRule | null>;
}

export interface BatchInvestigationLoader {
  getReport(ownerId: string, investigationId: string): Promise<IntelligenceReport | null>;
}

export interface BatchEvaluationResult {
  processed: number;
  inserted: number;
  existing: number;
  skipped: number;
  records: MonitoringEvaluationRecord[];
}

/**
 * Owner-scoped, bounded, idempotent evaluation pass.
 * Does not trade, sign, or start investigations. Incomplete freshness/coverage cannot confirm volume triggers.
 */
export async function runMonitoringEvaluationBatch(input: {
  nowMs: number;
  limit: number;
  evaluations: EvaluationStore;
  rules: BatchRuleLoader;
  investigations: BatchInvestigationLoader;
}): Promise<BatchEvaluationResult> {
  assertResearchSurface(intelligenceCapabilities);
  const pending = await input.evaluations.listPendingPairs(input.limit);
  const records: MonitoringEvaluationRecord[] = [];
  let inserted = 0;
  let existing = 0;
  let skipped = 0;

  for (const pair of pending) {
    const rule = await input.rules.getRule(pair.ownerId, pair.ruleId);
    const report = await input.investigations.getReport(pair.ownerId, pair.investigationId);
    if (!rule || !report || rule.ownerId !== pair.ownerId || report.ownerId !== pair.ownerId) {
      skipped += 1;
      continue;
    }
    if (
      rule.market.chainId !== report.market.chainId ||
      rule.market.venueId !== report.market.venueId ||
      rule.market.poolId !== report.market.poolId
    ) {
      skipped += 1;
      continue;
    }

    const gates = assessEvidenceFreshnessAndCoverage(report);
    let triggered = false;
    let reason: string;

    if (rule.kind === "indexer-not-healthy") {
      const evaluation = evaluateMonitoringRule(rule, report);
      triggered = evaluation.triggered;
      reason = evaluation.reason;
    } else if (!gates.freshnessOk || !gates.coverageOk) {
      triggered = false;
      reason = `Withheld quote-volume evaluation: ${gates.reasons.join(" ") || "evidence is incomplete."}`;
    } else {
      const evaluation = evaluateMonitoringRule(rule, report);
      triggered = evaluation.triggered;
      reason = evaluation.reason;
    }

    const record: MonitoringEvaluationRecord = {
      id: crypto.randomUUID(),
      ownerId: pair.ownerId,
      ruleId: pair.ruleId,
      investigationId: pair.investigationId,
      triggered,
      reason,
      freshnessOk: gates.freshnessOk,
      coverageOk: gates.coverageOk,
      createdAtMs: input.nowMs,
    };
    assertResearchSurface({ ...record, executionAllowed: false });
    const outcome = await input.evaluations.saveIdempotent(record);
    if (outcome === "inserted") {
      inserted += 1;
      records.push(record);
    } else {
      existing += 1;
      const prior = await input.evaluations.find(pair.ownerId, pair.ruleId, pair.investigationId);
      if (prior) records.push(prior);
    }
  }

  return { processed: pending.length, inserted, existing, skipped, records };
}
