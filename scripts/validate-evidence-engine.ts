import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { assessIndexerHealth } from "../lib/intelligence/evidence/health";
import { investigateMarket, investigateSnapshot } from "../lib/intelligence/evidence/runner";
import { bundleFromDiscovery } from "../lib/intelligence/evidence/discovery-map";
import { assessIndexedCoverage } from "../lib/intelligence/evidence/coverage";
import { verifySwapProofs } from "../lib/intelligence/evidence/proof-batch";
import { assertDiscoverySelect, discoveryReadUrl } from "../lib/intelligence/evidence/discovery-read";
import { canonicalConflicts, invalidateReorganizedFindings, verifySwapOnCanonicalChain } from "../lib/intelligence/evidence/canonical";
import { intelligenceDatabaseUrl } from "../lib/intelligence/evidence/database";
import { orchestrateInvestigation } from "../lib/intelligence/evidence/orchestrator";
import { investigateLiquidity } from "../lib/intelligence/evidence/liquidity";
import { investigateWallets } from "../lib/intelligence/evidence/wallet";
import { investigateTokenRisk } from "../lib/intelligence/evidence/token-risk";
import { investigateChart } from "../lib/intelligence/evidence/chart";
import { auditActivityCalculations } from "../lib/intelligence/evidence/analysis";
import { detectContradictoryObservations, rejectUnsupportedClaims } from "../lib/intelligence/evidence/claims";
import { sampleSafeHead } from "../lib/intelligence/evidence/safe-head";
import { createSqlInvestigationStore, MemoryInvestigationStore, type InvestigationStore } from "../lib/intelligence/evidence/store";
import { parseInvestigationRequest, startInvestigation } from "../lib/intelligence/evidence/service";
import { answerFollowUp, evaluateMonitoringRule } from "../lib/intelligence/evidence/follow-up";
import { intelligenceCapabilities } from "../lib/intelligence/evidence/security";
import type { ActivitySnapshot, Finding, IndexedSwap, MarketKey } from "../lib/intelligence/evidence/types";
import { robinhoodMainnetRpcUrl } from "../lib/discovery/venues";

const market: MarketKey = { chainId: 4663, venueId: "uniswap-v2", poolId: `0x${"a".repeat(40)}` };
const now = 1_800_000_000_000;
const start = now - 60 * 60_000;
const earlier = start - 60 * 60_000;
const hash = `0x${"b".repeat(64)}`;

function swap(idx: number, timestampMs: number, amountQuoteRaw = "1000000"): IndexedSwap {
  return {
    proof: {
      chainId: 4663,
      venueId: "uniswap-v2",
      poolId: market.poolId,
      blockNumber: 900,
      blockHash: hash,
      transactionHash: `0x${idx.toString(16).padStart(64, "0")}`,
      logIndex: idx,
    },
    timestampMs,
    quoteToken: `0x${"c".repeat(40)}`,
    quoteDecimals: 6,
    amountQuoteRaw,
  };
}

function fixture(): ActivitySnapshot {
  return {
    market: { ...market },
    checkpoint: {
      chainId: 4663,
      venueId: "uniswap-v2",
      lastIndexedBlock: 980,
      checkpointUpdatedAtMs: now - 10_000,
      safeHeadBlock: 985,
      safeHeadObservedAtMs: now - 10_000,
    },
    current: { startMs: start, endMs: now, coverage: "complete" },
    previous: { startMs: earlier, endMs: start, coverage: "complete" },
    hasHistoryGap: false,
    swaps: [swap(1, earlier + 2000), swap(2, start + 2000, "2000000"), swap(3, start + 3000, "3000000")],
  };
}

const checks: Array<[string, () => void | Promise<void>]> = [];
const test = (name: string, fn: () => void | Promise<void>) => checks.push([name, fn]);

test("quote volume is reproducible and evidence references resolve", () => {
  const report = investigateSnapshot(fixture(), now);
  assert.equal(report.status, "COMPLETED");
  assert.equal(report.executionAllowed, false);
  assert.equal(report.health.status, "HEALTHY");
  const calc = report.evidence.find((record) => record.category === "deterministic-calculation");
  assert.equal(calc?.data.currentQuoteVolume, "5");
  assert.equal(calc?.data.previousQuoteVolume, "1");
  const comparison = report.findings.find((finding) => finding.kind === "quote-volume-change");
  assert.equal(comparison?.status, "VERIFIED");
  assert.equal(comparison?.calculations.changeBps, "40000");
  const ids = new Set(report.evidence.map((record) => record.id));
  assert.ok(report.findings.every((finding) => finding.evidenceIds.every((id) => ids.has(id))));
});

test("stale checkpoint, missing head, and lag block findings", () => {
  const stale = fixture();
  stale.checkpoint!.checkpointUpdatedAtMs = now - 16 * 3_600_000;
  assert.equal(investigateSnapshot(stale, now).health.status, "STALE");
  assert.equal(investigateSnapshot(stale, now).findings.length, 0);
  const missing = fixture();
  missing.checkpoint!.safeHeadBlock = null;
  assert.equal(assessIndexerHealth(market, missing.checkpoint, now).status, "UNKNOWN");
  const lagging = fixture();
  lagging.checkpoint!.safeHeadBlock = 10_000;
  assert.equal(investigateSnapshot(lagging, now).health.status, "LAGGING");
});

test("quiet markets, unknown coverage, gaps, duplicates, and bad proofs block unsupported claims", () => {
  const quiet = fixture();
  quiet.swaps = [swap(7, earlier + 1000)];
  const quietReport = investigateSnapshot(quiet, now);
  assert.equal(quietReport.health.status, "HEALTHY");
  assert.equal(quietReport.findings.find((finding) => finding.kind === "swap-activity")?.calculations.currentSwaps, 0);
  const unknown = fixture();
  unknown.current.coverage = "unknown";
  assert.equal(investigateSnapshot(unknown, now).status, "BLOCKED");
  const gap = fixture();
  gap.hasHistoryGap = true;
  assert.equal(investigateSnapshot(gap, now).status, "BLOCKED");
  const duplicate = fixture();
  duplicate.swaps.push(duplicate.swaps[0]!);
  assert.match(investigateSnapshot(duplicate, now).warnings.join(" "), /Duplicate swap evidence/);
  const broken = fixture();
  broken.swaps[0]!.proof.transactionHash = "broken";
  assert.equal(investigateSnapshot(broken, now).status, "BLOCKED");
  const mixed = fixture();
  mixed.swaps[0]!.quoteToken = `0x${"d".repeat(40)}`;
  assert.equal(investigateSnapshot(mixed, now).status, "BLOCKED");
  const unsupported = fixture();
  unsupported.market.poolId = "not-a-pool";
  assert.equal(investigateSnapshot(unsupported, now).status, "BLOCKED");
});

test("zero previous volume is withheld and provider failures stay closed", async () => {
  const data = fixture();
  data.swaps = data.swaps.filter((item) => item.timestampMs >= start);
  assert.equal(investigateSnapshot(data, now).findings.find((finding) => finding.kind === "quote-volume-change")?.status, "WITHHELD");
  const failed = await investigateMarket(market, { getActivitySnapshot: async () => { throw new Error("upstream unavailable"); } }, now);
  assert.equal(failed.status, "BLOCKED");
  assert.equal(failed.executionAllowed, false);
  const wrong = await investigateMarket(market, { getActivitySnapshot: async () => ({ ...fixture(), market: { ...market, poolId: `0x${"d".repeat(40)}` } }) }, now);
  assert.equal(wrong.status, "BLOCKED");
  const old = fixture();
  const shift = 24 * 3_600_000;
  old.current.startMs -= shift;
  old.current.endMs -= shift;
  old.previous.startMs -= shift;
  old.previous.endMs -= shift;
  old.swaps = old.swaps.map((item) => ({ ...item, timestampMs: item.timestampMs - shift }));
  assert.match(investigateSnapshot(old, now).warnings.join(" "), /too old/);
  const testnet = fixture();
  testnet.market.chainId = 46630 as 4663;
  assert.equal(investigateSnapshot(testnet, now).status, "BLOCKED");
});

test("tampered calculations and unsupported wording are rejected", () => {
  const snapshot = fixture();
  const report = investigateSnapshot(snapshot, now);
  const tampered = report.findings.map((finding) => finding.kind === "quote-volume-change" ? { ...finding, calculations: { ...finding.calculations, changeBps: "1" } } : finding);
  assert.match(auditActivityCalculations(snapshot, tampered) ?? "", /does not match/);
  const rejected = rejectUnsupportedClaims([{ ...report.findings[0]!, statement: "Whale accumulation is confirmed" }]);
  assert.equal(rejected[0]?.status, "REJECTED");
});

test("V4 deltas, wallet routers, token bytecode, and candle gaps stay unavailable", () => {
  const liquidity = investigateLiquidity(market, [{
    venueId: "uniswap-v4",
    blockNumber: 10,
    blockHash: hash,
    timestampMs: now,
    source: "v4-liquidity-delta",
    liquidityDelta: "5",
  }]);
  assert.equal(liquidity.findings[0]?.status, "UNAVAILABLE");
  assert.equal(JSON.stringify(liquidity).includes("TVL"), false);
  const wallets = investigateWallets({
    market,
    infrastructure: [],
    flows: [{ txHash: `0x${"1".repeat(64)}`, logIndex: 1, blockNumber: 10, blockHash: hash, trader: `0x${"e".repeat(40)}`, sender: `0x${"e".repeat(40)}`, attribution: "event-sender", quoteAmountRaw: "10" }],
  });
  assert.equal(wallets.findings[0]?.status, "UNAVAILABLE");
  assert.equal(investigateTokenRisk({ market, token: `0x${"c".repeat(40)}`, verification: "bytecode-only", sourceName: null, ownerRenounced: null, mintable: null, pauseable: null, transferRestricted: null }).findings[0]?.status, "UNAVAILABLE");
  const chart = investigateChart({ market, interval: "1h", windowStartMs: start, windowEndMs: now, coverage: "partial", priceMeaning: "quote-per-base", bars: [] });
  assert.equal(chart.findings[0]?.status, "UNAVAILABLE");
  const complete = investigateChart({
    market,
    interval: "1h",
    windowStartMs: start,
    windowEndMs: now,
    coverage: "complete",
    priceMeaning: "quote-per-base",
    bars: [{ interval: "1h", openTimeMs: start, open: "1", high: "1.5", low: "0.5", close: "1.2", txCount: 3 }],
  });
  assert.equal(complete.findings[0]?.status, "VERIFIED");
  assert.equal(complete.findings[0]?.calculations.returnBps, "2000");
  const volStart = now - 3 * 3_600_000;
  const volatile = investigateChart({
    market,
    interval: "1h",
    windowStartMs: volStart,
    windowEndMs: now,
    coverage: "complete",
    priceMeaning: "quote-per-base",
    bars: [
      { interval: "1h", openTimeMs: volStart, open: "1", high: "2", low: "1", close: "1", txCount: 1, volumeQuoteRaw: "10" },
      { interval: "1h", openTimeMs: volStart + 3_600_000, open: "1", high: "2", low: "1", close: "2", txCount: 1, volumeQuoteRaw: "15" },
      { interval: "1h", openTimeMs: volStart + 2 * 3_600_000, open: "2", high: "2", low: "1", close: "1", txCount: 1, volumeQuoteRaw: "25" },
    ],
  });
  assert.equal(volatile.findings[0]?.calculations.volatilityBps, "7500");
  assert.equal(volatile.findings[0]?.calculations.volumeQuoteRaw, "50");
  const reserves = investigateLiquidity(market, [{
    venueId: "uniswap-v2",
    blockNumber: 10,
    blockHash: hash,
    timestampMs: now,
    source: "v2-sync",
    reserveBaseRaw: "1000000000000000000",
    reserveQuoteRaw: "2000000",
    baseDecimals: 18,
    quoteDecimals: 6,
  }]);
  assert.equal(reserves.findings[0]?.status, "VERIFIED");
  assert.equal(reserves.findings[0]?.statement.includes("2 quote"), true);
  const attributed = investigateWallets({
    market,
    infrastructure: [],
    flows: [{ txHash: `0x${"1".repeat(64)}`, logIndex: 2, blockNumber: 10, blockHash: hash, trader: `0x${"9".repeat(40)}`, sender: `0x${"e".repeat(40)}`, attribution: "tx-from", quoteAmountRaw: "10" }],
  });
  assert.equal(attributed.findings[0]?.status, "VERIFIED");
  assert.equal(attributed.findings[0]?.calculations.attributedAddresses, 1);
  const token = investigateTokenRisk({
    market,
    token: `0x${"c".repeat(40)}`,
    verification: "verified-source",
    sourceName: "verified-source-record",
    ownerRenounced: false,
    mintable: true,
    pauseable: null,
    transferRestricted: true,
  });
  assert.equal(token.findings.every((finding) => finding.classification === "third-party-observation"), true);
  assert.equal(token.findings.some((finding) => finding.statement.includes("pauseable")), false);
});

test("contradictory reserves and duplicate evidence are withheld", () => {
  const conflict = investigateLiquidity(market, [
    { venueId: "uniswap-v2", blockNumber: 10, blockHash: hash, timestampMs: now, source: "v2-sync", reserveBaseRaw: "1", reserveQuoteRaw: "2", baseDecimals: 18, quoteDecimals: 6 },
    { venueId: "uniswap-v2", blockNumber: 10, blockHash: hash, timestampMs: now, source: "v2-sync", reserveBaseRaw: "1", reserveQuoteRaw: "9", baseDecimals: 18, quoteDecimals: 6 },
  ]);
  assert.equal(conflict.findings[0]?.status, "WITHHELD");
  const contradictions = detectContradictoryObservations([
    { id: "same", category: "onchain-swap", market, observedAtMs: now, source: { chainId: 4663 }, description: "one", data: { amount: "1" } },
    { id: "same", category: "onchain-swap", market, observedAtMs: now, source: { chainId: 4663 }, description: "two", data: { amount: "2" } },
  ]);
  assert.equal(contradictions.length, 1);
});

test("discovery mapping requires receipt proofs and recorded bucket coverage", () => {
  assert.throws(() => bundleFromDiscovery({
    market: null,
    indexer: null,
    safeHead: null,
    rawRetentionMs: null,
    canonicalProofs: [],
    swaps: [],
    chart: null,
    liquidity: null,
    wallets: null,
    tokenRisk: null,
    metricBuckets: null,
    metricCursor: null,
    metricsSinceMs: null,
    metricRetentionMs: null,
    unverifiedSwapCount: 0,
    truncated: false,
    reorganized: false,
    proofProgress: null,
  }, now, 3_600_000), /Unsupported market/);
  const tx = `0x${"1".repeat(64)}`;
  const blocked = bundleFromDiscovery({
    market: { chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId, quoteNormalizedAddress: `0x${"c".repeat(40)}`, quoteDecimals: 6 },
    indexer: { chainId: 4663, venueId: "uniswap-v2", lastBlock: 980n, updatedAtMs: now - 10_000 },
    safeHead: { blockNumber: 985, blockHash: hash, observedAtMs: now - 10_000, source: "rpc" },
    rawRetentionMs: 3 * 3_600_000,
    canonicalProofs: [],
    swaps: [{ txHash: tx, logIndex: 1, blockNumber: 900n, timestampMs: start + 1000, quoteAmount: "1000000" }],
    chart: null,
    liquidity: null,
    wallets: null,
    tokenRisk: null,
    metricBuckets: null,
    metricCursor: { sinceMs: now - 4 * 3_600_000, throughMs: now },
    metricsSinceMs: now - 4 * 3_600_000,
    metricRetentionMs: 26 * 3_600_000,
    unverifiedSwapCount: 1,
    truncated: false,
    reorganized: false,
    proofProgress: null,
  }, now, 3_600_000);
  assert.equal(blocked.snapshot.swaps.length, 0);
  assert.equal(blocked.snapshot.current.coverage, "unknown");
  assert.match(blocked.sourceNotes.join(" "), /Unverified swaps keep the raw window unknown/);
  const buckets = [];
  for (let time = now - 2 * 3_600_000; time < now; time += 300_000) buckets.push({ openTimeMs: time, quoteAmountRaw: "1" });
  const proven = bundleFromDiscovery({
    ...blocked.snapshot,
    market: { chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId, quoteNormalizedAddress: `0x${"c".repeat(40)}`, quoteDecimals: 6 },
    indexer: { chainId: 4663, venueId: "uniswap-v2", lastBlock: 980, updatedAtMs: now - 10_000 },
    safeHead: { blockNumber: 985, blockHash: hash, observedAtMs: now - 10_000, source: "rpc" as const },
    rawRetentionMs: 4 * 3_600_000,
    canonicalProofs: [{ txHash: tx, logIndex: 1, blockNumber: 900, blockHash: hash, verifiedBy: "rpc-receipt" as const }],
    swaps: [{ txHash: tx, logIndex: 1, blockNumber: 900, timestampMs: start + 1000, quoteAmount: "1000000" }],
    chart: null,
    liquidity: null,
    wallets: null,
    tokenRisk: null,
    metricBuckets: buckets,
    metricCursor: { sinceMs: now - 4 * 3_600_000, throughMs: now },
    metricsSinceMs: now - 4 * 3_600_000,
    metricRetentionMs: 26 * 3_600_000,
    unverifiedSwapCount: 0,
    truncated: false,
    reorganized: false,
    proofProgress: { done: true, verified: 1, remaining: 0, invalidated: 0, cursor: null, proofs: [], invalidatedKeys: [] },
  }, now, 3_600_000);
  assert.equal(proven.snapshot.current.coverage, "complete");
  assert.equal(proven.snapshot.hasHistoryGap, false);
  assert.equal(proven.snapshot.swaps.length, 1);
  assert.equal(proven.snapshot.swaps[0]?.proof.blockHash, hash);
});

test("authorization, rate limit, persistence, and monitoring stay owner scoped", async () => {
  const store = new MemoryInvestigationStore();
  const source = { async getBundle() { throw new Error("upstream unavailable"); } };
  const first = await startInvestigation({ ownerId: "owner-a", market, nowMs: now, source, store });
  assert.equal(first.httpStatus, 200);
  assert.equal(first.report?.executionAllowed, false);
  const saved = await store.get("owner-a", first.report!.id);
  assert.ok(saved);
  assert.equal(await store.get("owner-b", first.report!.id), null);
  for (let index = 0; index < 4; index += 1) await startInvestigation({ ownerId: "owner-a", market, nowMs: now, source, store });
  const limited = await startInvestigation({ ownerId: "owner-a", market, nowMs: now, source, store });
  assert.equal(limited.httpStatus, 429);
  const invalidChain = parseInvestigationRequest({ chainId: 1, venueId: "uniswap-v2", poolId: market.poolId });
  assert.equal("error" in invalidChain ? invalidChain.error : "", "Invalid chain ID");
  const follow = answerFollowUp(saved!.report, "Is this whale accumulation?");
  assert.equal(follow.newResearch, false);
  assert.equal(follow.kind, "stored-evidence-lookup");
  assert.equal(follow.executionAllowed, false);
  const rule = evaluateMonitoringRule({ kind: "indexer-not-healthy", thresholdBps: null }, saved!.report);
  assert.equal(rule.executionAllowed, false);
  assert.equal(rule.triggered, true);
});

test("coverage, receipt verification, and reorg conflicts are explicit", async () => {
  const cursor = { cursorSinceMs: now - 3_600_000, cursorThroughMs: now, metricsSinceMs: now - 3_600_000, retentionStartMs: now - 3_600_000, bucketMs: 300_000, unverifiedObservations: 0, reorganized: false as const };
  const missingBucket = assessIndexedCoverage({ ...cursor, startMs: now - 600_000, endMs: now, activityOpenTimes: [now - 600_000], claim: "metric-aggregate" });
  assert.equal(missingBucket.coverage, "complete");
  assert.equal(missingBucket.historyGap, false);
  assert.deepEqual(missingBucket.verifiedEmptyOpenTimes, [now - 300_000]);
  assert.equal(missingBucket.intervals.some((interval) => interval.kind === "verified-empty"), true);
  const noCursor = assessIndexedCoverage({ ...cursor, cursorSinceMs: null, cursorThroughMs: null, startMs: now - 600_000, endMs: now, activityOpenTimes: [now - 600_000, now - 300_000], claim: "metric-aggregate" });
  assert.equal(noCursor.coverage, "unknown");
  assert.equal(noCursor.historyGap, false);
  const emptyCandle = assessIndexedCoverage({ ...cursor, startMs: now - 600_000, endMs: now, activityOpenTimes: [now - 600_000], claim: "candles" });
  assert.equal(emptyCandle.coverage, "unknown");
  assert.equal(emptyCandle.historyGap, false);
  assert.equal(emptyCandle.intervals.some((interval) => interval.kind === "verified-empty"), false);
  const reorg = assessIndexedCoverage({ ...cursor, startMs: now - 600_000, endMs: now, activityOpenTimes: [now - 600_000, now - 300_000], reorganized: true, claim: "raw-swaps" });
  assert.equal(reorg.coverage, "unknown");
  assert.equal(reorg.intervals[0]?.kind, "reorganized");
  const tx = `0x${"4".repeat(64)}`;
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { method: string };
    if (body.method === "eth_getTransactionReceipt") {
      return new Response(JSON.stringify({ result: { blockNumber: "0x64", blockHash: hash, from: `0x${"9".repeat(40)}`, logs: [{ logIndex: "0x1" }] } }));
    }
    return new Response(JSON.stringify({ result: { hash } }));
  }) as typeof fetch;
  const proof = await verifySwapOnCanonicalChain({ rpcUrl: "https://rpc.example", blockNumber: 100, transactionHash: tx, logIndex: 1, claimedBlockHash: hash, fetchImpl });
  assert.equal(proof.verifiedBy, "rpc-receipt");
  await assert.rejects(verifySwapOnCanonicalChain({ rpcUrl: "https://rpc.example", blockNumber: 100, transactionHash: tx, logIndex: 1, claimedBlockHash: `0x${"c".repeat(64)}`, fetchImpl }), /invalidated/);
  const conflicts = canonicalConflicts([{ id: "swap-1", category: "onchain-swap", market, observedAtMs: now, source: { chainId: 4663, blockNumber: 100, blockHash: hash }, description: "swap", data: {} }], new Map([[100, `0x${"d".repeat(64)}`]]));
  assert.deepEqual(conflicts, ["swap-1"]);
  assert.throws(() => intelligenceDatabaseUrl({ INTELLIGENCE_DATABASE_URL: "postgresql://127.0.0.1/pairfi_discovery" }), /isolated/);
  assert.throws(() => intelligenceDatabaseUrl({ VERCEL: "1", INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev" }), /Hosted Preview cannot open the investigation database/);
  assert.throws(() => discoveryReadUrl({ VERCEL: "1", DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read@127.0.0.1:5432/pairfi" }), /Hosted Preview cannot open the Discovery database/);
  assert.throws(() => discoveryReadUrl({ DISCOVERY_DATABASE_URL: "postgresql://127.0.0.1/pairfi_evidence_dev" }), /Discovery database/);
  assert.throws(() => discoveryReadUrl({ DISCOVERY_DATABASE_URL: "postgresql://pairfi@127.0.0.1:5432/pairfi" }), /SELECT-only/);
  assert.equal(discoveryReadUrl({ DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read@127.0.0.1:5432/pairfi" }).includes("/pairfi"), true);
  assert.throws(() => discoveryReadUrl({ DISCOVERY_DATABASE_URL: "postgresql://example.com/pairfi_discovery" }), /local/);
  assert.throws(() => assertDiscoverySelect("UPDATE \"DiscoveredSwap\" SET \"quoteAmount\" = 1"), /read-only/);
  const targets = [1, 2, 3].map((logIndex) => ({ txHash: `0x${logIndex.toString(16).padStart(64, "0")}`, logIndex, blockNumber: 100 }));
  let calls = 0;
  const limitedFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    const body = JSON.parse(String(init?.body)) as { method: string; params?: unknown[] };
    if (body.method === "eth_getTransactionReceipt") {
      const tx = String(body.params?.[0] ?? "");
      const logIndex = Number(BigInt(tx.slice(0, 4) === "0x00" ? `0x${tx.slice(-2)}` : "0x1"));
      return new Response(JSON.stringify({ result: { blockNumber: "0x64", blockHash: hash, from: `0x${"9".repeat(40)}`, logs: [{ logIndex: `0x${logIndex.toString(16)}` }] } }));
    }
    return new Response(JSON.stringify({ result: { hash } }));
  }) as typeof fetch;
  const firstPass = await verifySwapProofs({ targets, rpcUrl: "https://rpc.example", batchSize: 1, maxBatches: 1, delayMs: 0, sleep: async () => {}, fetchImpl: limitedFetch });
  assert.equal(firstPass.done, false);
  assert.equal(firstPass.verified, 1);
  assert.equal(firstPass.remaining, 2);
  const secondPass = await verifySwapProofs({ targets, rpcUrl: "https://rpc.example", prior: firstPass, batchSize: 8, maxBatches: 1, delayMs: 0, sleep: async () => {}, fetchImpl: limitedFetch });
  assert.equal(secondPass.done, true);
  assert.equal(secondPass.verified, 3);
  assert.equal(secondPass.proofs.length, 3);
  assert.ok(calls < 12);
  const saved = await orchestrateInvestigation({
    id: "reorg-1",
    ownerId: "owner-a",
    market,
    nowMs: now,
    windowMs: 60 * 60_000,
    persistence: "process-memory",
    source: { async getBundle() { return { snapshot: fixture(), chart: null, liquidity: null, wallets: null, tokenRisk: null, metrics: null, sourceNotes: [], proofProgress: null }; } },
  });
  const swapEvidence = saved.evidence.find((record) => record.category === "onchain-swap");
  assert.ok(swapEvidence);
  const invalidated = invalidateReorganizedFindings(saved, [swapEvidence.id]);
  assert.equal(invalidated.status, "BLOCKED");
  assert.equal(invalidated.sections.priceAndVolume.some((finding) => finding.status === "VERIFIED"), false);
  assert.match(invalidated.summary, /canonical block hashes changed/);
});

test("storage timeout fails closed and the same idempotency key retries one report", async () => {
  const inner = new MemoryInvestigationStore();
  let lookups = 0;
  let saves = 0;
  const source = { async getBundle() { throw new Error("upstream unavailable"); } };
  const store: InvestigationStore = {
    kind: "memory",
    async save(record) {
      saves += 1;
      await inner.save(record);
      if (saves === 1) throw new Error("statement timeout");
    },
    get: (ownerId, id) => inner.get(ownerId, id),
    list: (ownerId, limit) => inner.list(ownerId, limit),
    countSince: (ownerId, sinceMs) => inner.countSince(ownerId, sinceMs),
    async findIdempotent(ownerId, key) {
      lookups += 1;
      if (lookups === 1) throw new Error("connection timeout");
      return inner.findIdempotent(ownerId, key);
    },
    saveRule: (rule) => inner.saveRule(rule),
    listRules: (ownerId) => inner.listRules(ownerId),
    getRule: (ownerId, id) => inner.getRule(ownerId, id),
  };
  const lookup = await startInvestigation({ ownerId: "owner-a", market, nowMs: now, idempotencyKey: "retry-key", source, store });
  assert.equal(lookup.httpStatus, 503);
  assert.equal(lookup.report, undefined);
  assert.match(lookup.error ?? "", /Investigation storage is unavailable/);
  assert.doesNotMatch(lookup.error ?? "", /timeout/);
  const timedOutWrite = await startInvestigation({ ownerId: "owner-a", market, nowMs: now, idempotencyKey: "retry-key", source, store });
  assert.equal(timedOutWrite.httpStatus, 503);
  assert.equal(saves, 1);
  const retried = await startInvestigation({ ownerId: "owner-a", market, nowMs: now, idempotencyKey: "retry-key", source, store });
  assert.equal(retried.httpStatus, 200);
  assert.equal(retried.report?.ownerId, "owner-a");
  const rows = await inner.list("owner-a", 10);
  assert.equal(rows.length, 1);
  assert.equal(retried.report?.id, rows[0]?.id);
  assert.equal(await inner.get("owner-b", rows[0]!.id), null);
  assert.equal(saves, 1);
  const evidenceRoute = readFileSync(new URL("../app/api/intelligence/investigations/[id]/evidence/route.ts", import.meta.url), "utf8");
  const listRoute = readFileSync(new URL("../app/api/intelligence/investigations/route.ts", import.meta.url), "utf8");
  assert.match(evidenceRoute, /readInvestigation\(ownerId/);
  assert.match(listRoute, /listInvestigations[\s\S]*publicStorageError/);
  const migrationDoc = readFileSync(new URL("../docs/intelligence/terminal-integration.md", import.meta.url), "utf8");
  assert.match(migrationDoc, /pairfi_evidence_dev/);
  assert.match(migrationDoc, /20261123130000_market_investigations/);
  assert.match(migrationDoc, /does not run a migration/);
});

test("monitoring API stays request scoped; worker lease is separate and disabled by default", () => {
  const monitoring = readFileSync(new URL("../app/api/intelligence/monitoring/route.ts", import.meta.url), "utf8");
  const evaluate = readFileSync(new URL("../app/api/intelligence/monitoring/[id]/evaluate/route.ts", import.meta.url), "utf8");
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const model = schema.slice(schema.indexOf("model MarketMonitoringRule"), schema.indexOf("model MarketMonitoringWorkerLease"));
  assert.equal(/setInterval|node-cron|strategy\/scheduler/.test(monitoring + evaluate), false);
  assert.equal(/leaseUntil|lockedAt|nextRunAt/.test(model), false);
  assert.match(schema, /model MarketMonitoringWorkerLease/);
  const doc = readFileSync(new URL("../docs/intelligence/terminal-integration.md", import.meta.url), "utf8");
  assert.match(doc, /Automatic evaluation is not activated/);
  assert.match(doc, /Do not attach this route to the agents strategy scheduler/);
  assert.match(doc, /PAIRFI_MONITORING_WORKER_ENABLED=1/);
});

test("sql reads always bind the owner id", async () => {
  const queries: string[] = [];
  const store = createSqlInvestigationStore({
    async execute(text, params) {
      queries.push(`${text} ${JSON.stringify(params)}`);
    },
    async query(text, params) {
      queries.push(`${text} ${JSON.stringify(params)}`);
      return [];
    },
  });
  await store.get("owner-a", "inv-1");
  assert.match(queries.at(-1) ?? "", /"ownerId" = \$2/);
  assert.match(queries.at(-1) ?? "", /owner-a/);
});

test("research surface cannot sign or trade", () => {
  assert.equal(intelligenceCapabilities.executionAllowed, false);
  assert.equal(intelligenceCapabilities.transactionSigning, false);
  assert.equal(intelligenceCapabilities.autonomousTrading, false);
  const root = new URL("../lib/intelligence/evidence/", import.meta.url);
  const files = readdirSync(root).filter((name) => name.endsWith(".ts"));
  for (const name of files) {
    const text = readFileSync(join(root.pathname, name), "utf8");
    assert.equal(/\bsendTransaction\s*\(/.test(text), false, name);
    assert.equal(/\bsignTypedData\s*\(/.test(text), false, name);
  }
  const route = readFileSync(new URL("../app/api/intelligence/investigations/route.ts", import.meta.url), "utf8");
  assert.match(route, /readAgentOwnerId/);
});

test("safe head sample uses the returned block, not the checkpoint", async () => {
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { method: string };
    if (body.method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x3e8" }));
    return new Response(JSON.stringify({ result: { number: "0x3e0", hash: `0x${"ab".repeat(32)}`, timestamp: "0x65000000" } }));
  }) as typeof fetch;
  const sample = await sampleSafeHead({ rpcUrl: "https://rpc.example", confirmations: 8, nowMs: now, fetchImpl });
  assert.equal(sample.headBlock, 1000);
  assert.equal(sample.safeHeadBlock, 992);
  assert.equal(sample.observedAtMs, now);
});

test("orchestrated report keeps verified facts separate from unavailable sections", async () => {
  const snapshot = fixture();
  const report = await orchestrateInvestigation({
    id: "inv-orchestrated",
    ownerId: "owner-a",
    market,
    nowMs: now,
    windowMs: 3_600_000,
    persistence: "process-memory",
    source: { async getBundle() { return { snapshot, chart: null, liquidity: null, wallets: null, tokenRisk: null, metrics: null, sourceNotes: ["fixture"], proofProgress: null }; } },
  });
  assert.equal(report.executionAllowed, false);
  assert.equal(report.sections.priceAndVolume.some((finding: Finding) => finding.status === "VERIFIED"), true);
  assert.equal(report.sections.wallets[0]?.status, "UNAVAILABLE");
  assert.equal(report.confidence, "limited");
  assert.equal(report.evidence.some((record) => record.category === "chain-head"), true);
});

async function main() {
  let failed = 0;
  for (const [name, fn] of checks) {
    try {
      await fn();
      console.log(`ok ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${name}`);
      console.error(error);
    }
  }

  const rpcUrl = robinhoodMainnetRpcUrl();
  try {
    const sample = await sampleSafeHead({ rpcUrl, confirmations: 8, nowMs: Date.now() });
    const host = new URL(rpcUrl).host;
    console.log(`rpc-observation host=${host} head=${sample.headBlock} safe=${sample.safeHeadBlock} observedAt=${sample.observedAtMs}`);
    console.log("rpc-observation does not prove indexed market history or quote volume");
  } catch (error) {
    console.log(`rpc-observation unavailable: ${error instanceof Error ? error.message : "unknown"}`);
  }
  if (failed > 0) {
    console.error(`${failed} evidence-engine checks failed`);
    process.exit(1);
  }
  console.log("validate:evidence-engine passed");
}

void main();
