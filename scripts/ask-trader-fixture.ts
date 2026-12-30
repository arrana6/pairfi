import type { HostedDyorReport } from "@/lib/intel/report-contract";
import { INTEL_WINDOW_MS, type IntelWindowId } from "@/lib/intel/constants";
import { buildAskContext, composeAskDraft } from "@/lib/intel/ask";

export function researchFixture(url: URL, mode = "partial") {
  const parts = url.pathname.split("/");
  const chainId = Number(parts[4]) as 4663 | 46630, tokenAddress = parts[5];
  const window = url.searchParams.get("window") as IntelWindowId;
  const venue = url.searchParams.get("venue") as "pairfi-native" | "uniswap-v2" | "uniswap-v4", poolId = url.searchParams.get("poolId")!, marketKey = url.searchParams.get("marketKey")!;
  const baseToken = `0x${"1".padStart(40, "0")}`, quoteToken = `0x${"2".padStart(40, "0")}`;
  const assetSide = tokenAddress === quoteToken ? "quote" : "base";
  const now = Date.now(), generatedAt = new Date(now).toISOString();
  const sourceTime = new Date(now - (mode === "stale" ? 86400_000 : 30_000)).toISOString();
  const empty = { availability: "unavailable" as const, unavailableReason: "Fixture source unavailable", claims: [] };
  const claim = { text: `Synthetic ${chainId} ${assetSide} market observation. Cause unknown.${mode === "long" ? " Historical observations are partial and do not establish the cause. ".repeat(16) : ""}`, topic: "overview" as const, evidenceIds: ["fixture-evidence"], evidenceQuality: "low" as const, qualityReasons: ["Partial synthetic sample"], freshnessDependent: false };
  const report: HostedDyorReport = {
    schemaVersion: "ask-v1", chainId, tokenAddress, external: true, generatedAt, status: "partial",
    scope: { kind: "market", asset: { chainId, address: tokenAddress }, venue, poolId, marketKey, baseToken, quoteToken, assetSide, contributingMarkets: [{ chainId, venue, poolId, marketKey, baseToken, quoteToken, assetSide }], truncated: false, selectionPolicy: "exact market" },
    requestedWindow: window, effectiveWindow: { id: window, start: new Date(now - INTEL_WINDOW_MS[window]).toISOString(), end: generatedAt, completeness: "partial", gaps: ["Historical coverage incomplete"] },
    sources: [{ id: "fixture-market", status: "partial", sourceTimestamp: sourceTime, retrievedAt: generatedAt, completeness: "partial", gaps: ["Missing history"], truncated: false, reason: "Historical coverage incomplete", watermarks: [{ name: "Indexed", blockNumber: "1234", blockHash: null, timestamp: sourceTime }] }, { id: "wallets", status: "unavailable", sourceTimestamp: null, retrievedAt: generatedAt, completeness: "unavailable", gaps: [], truncated: false, reason: "Wallet evidence unavailable", watermarks: [] }],
    completeness: "partial", gaps: ["Historical coverage incomplete"], truncated: false, contradictions: mode === "contradiction" ? ["Snapshot and history disagree on momentum."] : [], limitations: ["The cause is unknown; observations do not establish causation."],
    tokenIdentity: { ...empty, name: "Synthetic asset", symbol: "FIXTURE" }, marketSummary: { availability: "partial", unavailableReason: null, claims: [claim], marketCount: 1 }, marketActivity: { ...empty, swapCount: null, buyCount: null, sellCount: null }, liquidityActivity: empty, developerActivity: empty, walletActivity: empty, supplyActivity: empty, holderIntelligence: empty, recentChanges: empty, externalPresence: empty,
    metrics: [{ marketKey, name: "volumeUsd", metric: { value: null, unit: "USD", availability: "unavailable", confidence: "unavailable", freshness: { asOf: null, ageSeconds: null, status: "unknown" }, evidenceIds: [], reason: "Missing history" } }],
    dataAvailability: { wallets: "unavailable", markets: "partial" },
    evidence: [{ id: "fixture-evidence", sourceType: "PAIRFI_INDEX", sourceName: "Synthetic market fixture", chainId, tokenAddress, marketKey, timestamp: sourceTime, retrievedAt: generatedAt, txHash: null, blockNumber: "1234", url: `https://fixture.invalid/${"long-source/".repeat(30)}`, rawFact: `Synthetic observed market ${marketKey}. ${"Long evidence text. ".repeat(8)}`, structuredFact: { current: null, baseline: null }, completeness: "partial", evidenceQuality: "low", adapterVersion: "fixture-v1" }],
  };
  if (parts[3] === "dyor") return report;
  const question = url.searchParams.get("q")!;
  const context = buildAskContext({ report, question });
  return { schemaVersion: report.schemaVersion, status: report.status, generatedAt, context, draft: composeAskDraft(context) };
}
