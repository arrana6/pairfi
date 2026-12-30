/**
 * In-memory coverage, quota, budget, scheduler, and failover visibility checks.
 * No socket, PostgreSQL, wallet, or live RPC.
 */
import assert from "node:assert/strict";

import { discoveryVenueRegistry } from "../lib/discovery/venue-registry";
import { DiscoveryIngestBudget } from "../lib/discovery/ingest/budget";
import {
  HistoricalCoverageLedger,
  VenueCoverageBook,
  venueCoverageBookFromRegistry,
} from "../lib/discovery/ingest/coverage";
import { selectEligibleProvider } from "../lib/discovery/ingest/failover";
import { IngestProviderHealthTracker } from "../lib/discovery/ingest/health";
import {
  ProviderQuotaLedger,
  documentedFreeQuotaPolicies,
  quotaVisibilityByUnit,
  resetPinaxSharedQuotaLedgersForTests,
  sharedPinaxQuotaLedger,
  type ProviderQuotaPolicy,
} from "../lib/discovery/ingest/quota";
import { scheduleIngestWork } from "../lib/discovery/ingest/scheduler";
import { DiscoveryIngestError, type IngestCheckpoint } from "../lib/discovery/ingest/types";

const OBSERVED = "2026-12-30T00:00:00.000Z";
const DISCOVERY = "https://discovery-rpc.example.invalid/v2/not-a-secret";
const calls: string[] = [];

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  calls.push(String(input));
  throw new Error(`coverage visibility validator attempted a network call: ${String(input)}`);
}) as typeof fetch;

function hashFor(n: number): string {
  return `0x${n.toString(16).padStart(64, "0")}`;
}

function checkpoint(): IngestCheckpoint {
  return { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) };
}

function policyFor(provider: ProviderQuotaPolicy["provider"], unit?: ProviderQuotaPolicy["unit"]): ProviderQuotaPolicy {
  const policy = documentedFreeQuotaPolicies().find((row) => row.provider === provider && (unit == null || row.unit === unit));
  assert.ok(policy, `missing documented quota policy for ${provider}`);
  return policy;
}

function consume(ledger: ProviderQuotaLedger, amount: number): void {
  const reserved = ledger.reserve({ amount, priority: "P0", domain: ledger.domain });
  ledger.commit(reserved.id);
}

function assertInvertedCoverageRejected(): void {
  const ledger = new HistoricalCoverageLedger();
  ledger.markComplete(1n, 10n);
  assert.equal(ledger.covers(10n, 1n), false);
  assert.throws(
    () => ledger.markComplete(10n, 1n),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "malformed-coverage",
  );
  const report = ledger.report({
    nowMs: Date.parse(OBSERVED),
    lastObservedMs: Date.parse(OBSERVED),
    staleAfterMs: 60_000,
    requiredFrom: 10n,
    requiredTo: 1n,
  });
  assert.equal(report.completeCoverage, false);
  assert.equal(report.freshness, "incomplete");
}

function assertVenueLedgersStaySeparate(): void {
  const book = new VenueCoverageBook([{ venueId: "uniswap-v2", startBlock: 1n }]);
  const historical = book.ledger("uniswap-v2", "historical");
  const nearHead = book.ledger("uniswap-v2", "near-head");
  assert.notEqual(historical, nearHead);
  historical.markComplete(1n, 10n);
  historical.advanceHistoricalCursor({ lastBlock: 10n, hash: hashFor(10) });
  assert.equal(historical.covers(1n, 10n), true);
  assert.equal(nearHead.covers(1n, 10n), false);
  assert.equal(nearHead.historical, null);
  assert.equal(nearHead.nearHead, null);
  const nearReport = book.report({
    venueId: "uniswap-v2",
    window: "near-head",
    nowMs: Date.parse(OBSERVED),
    lastObservedMs: Date.parse(OBSERVED),
    staleAfterMs: 60_000,
    requiredFrom: 1n,
    requiredTo: 10n,
  });
  assert.equal(nearReport.completeCoverage, false);
  assert.equal(nearReport.window, "near-head");
}

function assertV3RegistryCoverageUnavailable(): void {
  const v3 = discoveryVenueRegistry().find((venue) => venue.venueId === "uniswap-v3");
  assert.ok(v3);
  assert.equal(v3.startBlock, null);
  assert.equal(v3.startBlockEvidence, null);
  assert.equal(v3.livePoller, false);
  const book = venueCoverageBookFromRegistry();
  const report = book.report({
    venueId: "uniswap-v3",
    window: "historical",
    nowMs: Date.parse(OBSERVED),
    lastObservedMs: Date.parse(OBSERVED),
    staleAfterMs: 60_000,
    requiredFrom: 1n,
    requiredTo: 10n,
  });
  assert.equal(report.freshness, "unavailable");
  assert.equal(report.startBlock, null);
  assert.equal(report.completeCoverage, false);
  assert.match(report.reason, /startBlock is null/);
}

function assertZeroQuotaFailsClosed(): void {
  const ledger = new ProviderQuotaLedger("discovery", {
    ...policyFor("alchemy-rpc"),
    hardLimit: 0,
    uncertaintyBps: 0,
  });
  const snapshot = ledger.snapshot();
  assert.equal(snapshot.hardLimit, 0);
  assert.equal(snapshot.remaining, 0);
  assert.equal(snapshot.band, "hard-cutoff");
  assert.throws(
    () => ledger.assertEnabled(),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-exhausted",
  );
  assert.throws(
    () => ledger.reserve({ amount: 1, priority: "P0", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-exhausted",
  );
  assert.equal(ledger.used, 0);
}

function assertQuotaUnitsStayUnsummed(): void {
  resetPinaxSharedQuotaLedgersForTests();
  const cu = new ProviderQuotaLedger("discovery", { ...policyFor("alchemy-rpc"), hardLimit: 100, uncertaintyBps: 0 });
  const ru = new ProviderQuotaLedger("discovery", { ...policyFor("chainstack-rpc"), hardLimit: 100, uncertaintyBps: 0 });
  const blocks = new ProviderQuotaLedger("discovery", {
    ...policyFor("graph-substreams", "processed-blocks"),
    hardLimit: 100,
    uncertaintyBps: 0,
  });
  const usd = sharedPinaxQuotaLedger("discovery").ledger;
  consume(cu, 10);
  consume(ru, 20);
  consume(blocks, 30);
  consume(usd, 40);
  const grouped = quotaVisibilityByUnit([cu, ru, blocks, usd]);
  assert.equal(grouped["compute-units"]?.length, 1);
  assert.equal(grouped["request-units"]?.length, 1);
  assert.equal(grouped["processed-blocks"]?.length, 1);
  assert.equal(grouped["usd-micro"]?.length, 1);
  assert.equal(grouped["compute-units"]?.[0]?.used, 10);
  assert.equal(grouped["request-units"]?.[0]?.used, 20);
  assert.equal(grouped["processed-blocks"]?.[0]?.used, 30);
  assert.equal(grouped["usd-micro"]?.[0]?.used, 40);
  assert.equal("total" in grouped, false);
  assert.equal("sum" in grouped, false);
  const units = Object.keys(grouped).sort();
  assert.deepEqual(units, ["compute-units", "processed-blocks", "request-units", "usd-micro"]);
  assert.equal(grouped["compute-units"]?.[0]?.unit, "compute-units");
  assert.equal(grouped["request-units"]?.[0]?.unit, "request-units");
  assert.equal(grouped["processed-blocks"]?.[0]?.unit, "processed-blocks");
  assert.equal(grouped["usd-micro"]?.[0]?.unit, "usd-micro");
  resetPinaxSharedQuotaLedgersForTests();
}

function assertZeroMonthlyCapFailsClosed(): void {
  const budget = new DiscoveryIngestBudget(300, 0);
  assert.equal(budget.remaining(), 0);
  assert.equal(budget.snapshot().exhausted, true);
  assert.throws(
    () => budget.charge("eth_blockNumber"),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-exhausted",
  );
  assert.equal(budget.usedCu, 0);
  assert.equal(budget.snapshot().monthlyCap, 0);
}

function assertSchedulerPausesAtZeroRemaining(): void {
  const health = new IngestProviderHealthTracker(["alchemy-rpc"]);
  health.recordSuccess("alchemy-rpc", OBSERVED);
  const quota = new ProviderQuotaLedger("discovery", {
    ...policyFor("alchemy-rpc"),
    hardLimit: 10,
    uncertaintyBps: 0,
  });
  consume(quota, 10);
  assert.equal(quota.snapshot().remaining, 0);
  const coverage = new HistoricalCoverageLedger();
  const start = checkpoint();
  const paused = scheduleIngestWork({
    work: { kind: "historical", priority: "P2", from: 100n, to: 102n },
    provider: "alchemy-rpc",
    quota,
    health,
    checkpoint: start,
    coverage,
  });
  assert.equal(paused.status, "paused");
  assert.equal(paused.status === "paused" && paused.checkpoint.lastBlock, start.lastBlock);
  assert.equal(paused.status === "paused" && paused.checkpoint.hash, start.hash);
  assert.equal(start.lastBlock, 99n);
}

function assertFailoverSkipsZeroRemaining(): void {
  const health = new IngestProviderHealthTracker(["alchemy-rpc"]);
  health.recordSuccess("alchemy-rpc", OBSERVED);
  const exhausted = new ProviderQuotaLedger("discovery", {
    ...policyFor("alchemy-rpc"),
    hardLimit: 10,
    uncertaintyBps: 0,
  });
  consume(exhausted, 10);
  assert.equal(exhausted.snapshot().remaining, 0);
  const available = new ProviderQuotaLedger("discovery", {
    ...policyFor("alchemy-rpc"),
    hardLimit: 10,
    uncertaintyBps: 0,
  });
  assert.ok((available.snapshot().remaining ?? 0) > 0);
  const env = { DISCOVERY_INGEST_PROFILE: "multi-provider", DISCOVERY_RPC_URL: DISCOVERY };
  assert.throws(
    () =>
      selectEligibleProvider({
        capability: "historicalIngestion",
        priority: "P2",
        health,
        env,
        candidates: [{ provider: "alchemy-rpc", quota: exhausted }],
      }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "no-eligible-provider",
  );
  const selected = selectEligibleProvider({
    capability: "historicalIngestion",
    priority: "P2",
    health,
    env,
    candidates: [
      { provider: "alchemy-rpc", quota: exhausted },
      { provider: "alchemy-rpc", quota: available },
    ],
  });
  assert.equal(selected, "alchemy-rpc");
}

function main(): void {
  assertInvertedCoverageRejected();
  assertVenueLedgersStaySeparate();
  assertV3RegistryCoverageUnavailable();
  assertZeroQuotaFailsClosed();
  assertQuotaUnitsStayUnsummed();
  assertZeroMonthlyCapFailsClosed();
  assertSchedulerPausesAtZeroRemaining();
  assertFailoverSkipsZeroRemaining();
  assert.equal(calls.length, 0);
  console.log("validate-discovery-coverage-visibility: coverage, quota units, and fail-closed zeros hold, no network");
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
}
