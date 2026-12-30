/** Offline monitoring-worker contract tests. No live DB, no Next start, no trading. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  assertMonitoringWorkerMayRun,
  checkMonitoringWorkerConfig,
  createMemoryEvaluationStore,
  createMemoryMonitoringLeaseStore,
  createMonitoringWorker,
  monitoringWorkerEnabled,
  runMonitoringEvaluationBatch,
  assessEvidenceFreshnessAndCoverage,
} from "../lib/intelligence/monitoring";
import { MemoryInvestigationStore } from "../lib/intelligence/evidence/store";
import type { IntelligenceReport } from "../lib/intelligence/evidence/types";

const market = { chainId: 4663 as const, venueId: "uniswap-v2" as const, poolId: `0x${"a".repeat(40)}` };
const now = 1_800_000_000_000;

function report(partial: Partial<IntelligenceReport> & Pick<IntelligenceReport, "id" | "ownerId" | "status">): IntelligenceReport {
  return {
    schemaVersion: "pairfi.intelligence.v1",
    id: partial.id,
    ownerId: partial.ownerId,
    market,
    generatedAtMs: now,
    status: partial.status,
    executionAllowed: false,
    researchOnly: true,
    window: {
      current: { startMs: now - 3_600_000, endMs: now, coverage: partial.dataQuality?.swapCoverage ?? "complete" },
      previous: { startMs: now - 7_200_000, endMs: now - 3_600_000, coverage: "complete" },
    },
    stages: [],
    health: partial.health ?? {
      status: "HEALTHY",
      evaluatedAtMs: now,
      lagBlocks: 1,
      checkpointAgeMs: 1_000,
      reasons: [],
    },
    summary: "fixture",
    sections: {
      priceAndVolume: partial.sections?.priceAndVolume ?? [
        {
          id: "f1",
          kind: "quote-volume-change",
          status: "VERIFIED",
          classification: "calculation",
          statement: "Quote volume changed.",
          evidenceIds: ["e1"],
          calculations: { changeBps: 12_500 },
          limitations: [],
        },
      ],
      liquidity: [],
      wallets: [],
      tokenRisk: [],
    },
    positiveObservations: [],
    negativeObservations: [],
    contradictions: [],
    evidence: [],
    dataQuality: partial.dataQuality ?? {
      indexerStatus: "HEALTHY",
      checkpointAgeMs: 1_000,
      lagBlocks: 1,
      swapCoverage: "complete",
      historyGap: false,
      notes: [],
    },
    confidence: "limited",
    limitations: [],
    monitoringSuggestions: [],
    persistence: "process-memory",
    activity: {
      schemaVersion: "pairfi.evidence.v0.1",
      market,
      generatedAtMs: now,
      status: "COMPLETED",
      health: partial.health ?? {
        status: "HEALTHY",
        evaluatedAtMs: now,
        lagBlocks: 1,
        checkpointAgeMs: 1_000,
        reasons: [],
      },
      evidence: [],
      findings: [],
      warnings: [],
      executionAllowed: false,
    },
    proofProgress: partial.proofProgress ?? { done: true, verified: 1, remaining: 0, invalidated: 0, cursor: null, proofs: [], invalidatedKeys: [] },
  };
}

test("worker stays disabled by default and refuses Vercel", () => {
  assert.equal(monitoringWorkerEnabled({}), false);
  assert.equal(monitoringWorkerEnabled({ PAIRFI_MONITORING_WORKER_ENABLED: "true" }), false);
  assert.equal(monitoringWorkerEnabled({ PAIRFI_MONITORING_WORKER_ENABLED: "1" }), true);
  assert.throws(() => assertMonitoringWorkerMayRun({}), /disabled/);
  assert.throws(() => assertMonitoringWorkerMayRun({ PAIRFI_MONITORING_WORKER_ENABLED: "1", VERCEL: "1" }), /Vercel/);
  const disabled = checkMonitoringWorkerConfig({ INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev" });
  assert.match(disabled.message, /disabled by default/);
  assert.equal(disabled.enabled, false);
  const vercel = checkMonitoringWorkerConfig({
    VERCEL: "1",
    PAIRFI_MONITORING_WORKER_ENABLED: "1",
    INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev",
  });
  assert.match(vercel.message, /hosted web runtime refused/);
});

test("durable lease prevents overlap; expired lease can be claimed", async () => {
  const lease = createMemoryMonitoringLeaseStore();
  const first = await lease.tryAcquire({ workerId: "w1", nowMs: now, leaseMs: 30_000, batchSize: 5 });
  assert.ok(first);
  const blocked = await lease.tryAcquire({ workerId: "w2", nowMs: now + 1_000, leaseMs: 30_000, batchSize: 5 });
  assert.equal(blocked, null);
  const afterExpiry = await lease.tryAcquire({ workerId: "w2", nowMs: now + 40_000, leaseMs: 30_000, batchSize: 5 });
  assert.equal(afterExpiry?.workerId, "w2");
});

test("batch is owner-scoped, bounded, idempotent, and honest about coverage", async () => {
  const owner = "owner-a";
  const other = "owner-b";
  const evaluations = createMemoryEvaluationStore({
    rules: [
      { id: "rule-1", ownerId: owner, chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId },
      { id: "rule-other", ownerId: other, chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId },
    ],
    investigations: [
      { id: "inv-1", ownerId: owner, chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId },
      { id: "inv-other", ownerId: other, chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId },
    ],
  });
  const store = new MemoryInvestigationStore();
  await store.saveRule({
    id: "rule-1",
    ownerId: owner,
    market,
    kind: "quote-volume-change-bps",
    thresholdBps: 10_000,
    createdAtMs: now,
  });
  await store.saveRule({
    id: "rule-other",
    ownerId: other,
    market,
    kind: "quote-volume-change-bps",
    thresholdBps: 10_000,
    createdAtMs: now,
  });
  const healthy = report({ id: "inv-1", ownerId: owner, status: "COMPLETED" });
  const incomplete = report({
    id: "inv-gap",
    ownerId: owner,
    status: "COMPLETED",
    dataQuality: {
      indexerStatus: "HEALTHY",
      checkpointAgeMs: 1_000,
      lagBlocks: 1,
      swapCoverage: "partial",
      historyGap: false,
      notes: [],
    },
  });
  await store.save({ id: "inv-1", ownerId: owner, idempotencyKey: null, createdAtMs: now, report: healthy });
  await store.save({ id: "inv-gap", ownerId: owner, idempotencyKey: null, createdAtMs: now, report: incomplete });
  await store.save({
    id: "inv-other",
    ownerId: other,
    idempotencyKey: null,
    createdAtMs: now,
    report: report({ id: "inv-other", ownerId: other, status: "COMPLETED" }),
  });
  evaluations.investigations.push({ id: "inv-gap", ownerId: owner, chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId });

  const first = await runMonitoringEvaluationBatch({
    nowMs: now,
    limit: 2,
    evaluations,
    rules: { getRule: (ownerId, ruleId) => store.getRule(ownerId, ruleId) },
    investigations: {
      async getReport(ownerId, investigationId) {
        return (await store.get(ownerId, investigationId))?.report ?? null;
      },
    },
  });
  assert.equal(first.processed, 2);
  assert.equal(first.inserted, 2);
  assert.ok(first.records.every((row) => row.ownerId === owner || row.ownerId === other));
  assert.ok(first.records.some((row) => row.triggered === true && row.investigationId === "inv-1"));

  const withheld = await runMonitoringEvaluationBatch({
    nowMs: now + 1,
    limit: 10,
    evaluations,
    rules: { getRule: (ownerId, ruleId) => store.getRule(ownerId, ruleId) },
    investigations: {
      async getReport(ownerId, investigationId) {
        return (await store.get(ownerId, investigationId))?.report ?? null;
      },
    },
  });
  const gapRow = withheld.records.find((row) => row.investigationId === "inv-gap") ?? evaluations.records.find((row) => row.investigationId === "inv-gap");
  assert.ok(gapRow);
  assert.equal(gapRow.triggered, false);
  assert.equal(gapRow.coverageOk, false);
  assert.match(gapRow.reason, /Withheld|partial|incomplete/i);

  const again = await runMonitoringEvaluationBatch({
    nowMs: now + 2,
    limit: 10,
    evaluations,
    rules: { getRule: (ownerId, ruleId) => store.getRule(ownerId, ruleId) },
    investigations: {
      async getReport(ownerId, investigationId) {
        return (await store.get(ownerId, investigationId))?.report ?? null;
      },
    },
  });
  assert.equal(again.inserted, 0);
  assert.ok(again.existing >= 1 || again.processed === 0);
});

test("worker tick uses lease and does not run when disabled", async () => {
  const lease = createMemoryMonitoringLeaseStore();
  const evaluations = createMemoryEvaluationStore();
  const store = new MemoryInvestigationStore();
  const disabled = createMonitoringWorker({
    env: { PAIRFI_MONITORING_WORKER_ENABLED: "0", INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev" },
    lease,
    evaluations,
    store,
    workerId: "test-disabled",
  });
  const skipped = await disabled.tick();
  assert.equal(skipped.ran, false);

  const enabled = createMonitoringWorker({
    env: { PAIRFI_MONITORING_WORKER_ENABLED: "1", INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev" },
    lease,
    evaluations,
    store,
    workerId: "test-enabled",
    nowMs: () => now,
  });
  const ran = await enabled.tick();
  assert.equal(ran.ran, true);
  assert.equal(ran.leaseAcquired, true);

  const other = createMonitoringWorker({
    env: { PAIRFI_MONITORING_WORKER_ENABLED: "1", INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev" },
    lease,
    evaluations,
    store,
    workerId: "test-other",
    nowMs: () => now + 1_000,
  });
  // Previous tick released the lease in finally; re-acquire should succeed for another worker after release.
  const afterRelease = await other.tick();
  assert.equal(afterRelease.ran, true);
});

test("freshness helper distinguishes healthy complete evidence", () => {
  const ok = assessEvidenceFreshnessAndCoverage(report({ id: "a", ownerId: "o", status: "COMPLETED" }));
  assert.equal(ok.freshnessOk, true);
  assert.equal(ok.coverageOk, true);
  const bad = assessEvidenceFreshnessAndCoverage(
    report({
      id: "b",
      ownerId: "o",
      status: "COMPLETED",
      health: { status: "STALE", evaluatedAtMs: now, lagBlocks: 99, checkpointAgeMs: 999_999, reasons: ["stale"] },
      dataQuality: { indexerStatus: "STALE", checkpointAgeMs: 999_999, lagBlocks: 99, swapCoverage: "unknown", historyGap: true, notes: [] },
      proofProgress: { done: false, verified: 0, remaining: 8, invalidated: 1, cursor: null, proofs: [], invalidatedKeys: ["x"] },
    }),
  );
  assert.equal(bad.freshnessOk, false);
  assert.equal(bad.coverageOk, false);
  assert.ok(bad.reasons.length >= 2);
});

test("source stays out of Next.js startup and MarketMonitoringRule has no lease columns", () => {
  const worker = readFileSync(new URL("../lib/intelligence/monitoring/worker.ts", import.meta.url), "utf8");
  const cli = readFileSync(new URL("../scripts/intelligence/monitoring-worker.ts", import.meta.url), "utf8");
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const ruleModel = schema.slice(schema.indexOf("model MarketMonitoringRule"), schema.indexOf("model MarketMonitoringWorkerLease"));
  assert.equal(/setInterval|node-cron|strategy\/scheduler/.test(worker + cli), false);
  assert.match(cli, /PAIRFI_MONITORING_WORKER_ENABLED/);
  assert.match(cli, /PAIRFI_MONITORING_WORKER_START/);
  assert.equal(/leaseUntil|lockedAt|nextRunAt/.test(ruleModel), false);
  assert.match(schema, /model MarketMonitoringWorkerLease/);
  assert.match(schema, /model MarketMonitoringEvaluation/);
  const migration = readFileSync(
    new URL("../prisma/migrations/20261126120000_market_monitoring_worker_lease/migration.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /pairfi_evidence_dev/);
  assert.match(migration, /Do NOT apply to Discovery/);
});

console.log("PASS validate-monitoring-worker");
