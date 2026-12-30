/**
 * Pool Watcher evidence and template wiring. Fixture data only. No database socket.
 *
 * Run: node --import tsx scripts/validate-pool-watcher-evidence.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resultHandoff } from "../lib/agents/definitions/private-results";
import {
  notificationTarget,
  poolWatcherCreateSeed,
  poolWatcherEvidenceFromSignals,
  resolveAgentTemplateId,
} from "../lib/agents/pool-watcher";
import { toStrategySuggestion } from "../lib/agents/strategy/suggest";
import type { ChainObservation } from "../lib/agents/strategy/observations";
import { withExecutionDefaults, type AgentSignal } from "../lib/agents/strategy/types";
import type { DiscoveryWindowMetrics } from "../lib/discovery/terminal-metrics";
import { discoveryMarketHrefFrom, parseMarketKey } from "../lib/terminal/market-ref";
import { parseMarketScope } from "../lib/terminal/market-scope";
import { describeTerminalWhyNow } from "../lib/terminal/why-now";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const asset = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const quote = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const v2 = "0x1111111111111111111111111111111111111111";
const v3 = "0x3333333333333333333333333333333333333333";
const manager = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const tx = "0x" + "ab".repeat(32);

function window(over: Partial<DiscoveryWindowMetrics> = {}): DiscoveryWindowMetrics {
  return {
    start: "2026-01-01T00:00:00.000Z",
    end: "2026-01-01T00:05:00.000Z",
    priceChangePct: null,
    volumeQuote: null,
    volumeUsd: null,
    trades: null,
    buys: null,
    sells: null,
    coverage: "unavailable",
    asOf: null,
    reason: "fixture",
    ...over,
  };
}

function observation(): ChainObservation {
  return {
    id: "fixture-market",
    chainId: 4663,
    universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN",
    subjectRef: asset,
    symbol: "AAA",
    name: "Fixture",
    assetType: "TOKEN",
    observedAt: "2026-01-01T00:00:00.000Z",
    source: "pool-watcher-fixture",
    ageHours: 10,
    liquidityUsd: null,
    volumeUsd: null,
    volumeGrowthPct: null,
    holderCount: null,
    holderGrowthPct: null,
    transferCount: null,
    transferVelocity: null,
    buyCount: null,
    sellCount: null,
    whaleAccumulationWallets: null,
    whaleDistributionWallets: null,
    walletActivitySpike: null,
    listedOnPairFi: null,
    quoteAsset: quote,
    quoteSymbol: "USDG",
    creator: null,
    poolAddress: v3,
    venueId: "uniswap-v3",
    poolId: v3,
    window: "1h",
    evidence: {},
  };
}

function main() {
  assert.equal(resolveAgentTemplateId("pool-watcher"), "momentum-scout");
  assert.equal(resolveAgentTemplateId("momentum-scout"), "momentum-scout");
  assert.equal(resolveAgentTemplateId("whale-watcher"), "whale-watcher");

  const unavailable = poolWatcherEvidenceFromSignals({
    chainId: 4663,
    venueId: "uniswap-v3",
    poolId: v3,
    window: "1h",
    signals: [{ type: "VOLUME_GROWTH", available: false, evidence: { volumeUsd: 0, missing: true } }],
  });
  assert.ok(unavailable);
  assert.equal(unavailable.coverage, "unavailable");
  assert.deepEqual(unavailable.metrics, {
    volumeUsd: null,
    volumeQuote: null,
    trades: null,
    priceChangePct: null,
    liquidityUsd: null,
  });
  assert.equal(unavailable.marketKey, `4663:uniswap-v3:${v3}`);
  assert.equal(unavailable.marketKey.split(":").length, 3);
  assert.equal("poolManager" in unavailable, false);
  assert.equal(unavailable.marketKey.includes(manager), false);
  assert.equal(parseMarketKey(unavailable.marketKey)?.venueId, "uniswap-v3");
  assert.equal(discoveryMarketHrefFrom(unavailable.marketKey), `/discovery/markets/4663/uniswap-v3/${v3}`);
  assert.equal(resultHandoff({
    id: "fixture",
    kind: "suggestion",
    baseToken: asset,
    quoteAsset: quote,
    pairId: null,
    evidence: unavailable,
  }).marketHref, `/discovery/markets/4663/uniswap-v3/${v3}`);
  assert.equal(notificationTarget(unavailable, "/agents/my/agent?suggestion=fixture"), `/discovery/markets/4663/uniswap-v3/${v3}`);
  assert.equal(notificationTarget({ marketKey: `4663:uniswap-v2:${v2}:${manager}` }, "/agents/my/agent"), "/agents/my/agent");

  const measured = poolWatcherEvidenceFromSignals({
    chainId: 4663,
    venueId: "uniswap-v2",
    poolId: v2,
    window: "24h",
    signals: [
      { type: "VOLUME_GROWTH", available: true, evidence: { volumeUsd: 10, txHash: tx } },
      { type: "LIQUIDITY_HEALTH", available: false, evidence: { liquidityUsd: 0 } },
    ],
  });
  assert.ok(measured);
  assert.equal(measured.coverage, "complete");
  assert.equal(measured.metrics.volumeUsd, 10);
  assert.equal(measured.metrics.liquidityUsd, null);
  assert.equal(measured.metrics.trades, null);
  assert.deepEqual(measured.txRefs, [tx]);
  assert.equal(measured.ruleSetId, "momentum-scout");
  assert.equal(measured.agentLogicVersion, "pool-watcher.v1");
  assert.equal(discoveryMarketHrefFrom(measured.marketKey), `/discovery/markets/4663/uniswap-v2/${v2}`);

  const strategy = withExecutionDefaults({
    universe: "ROBINHOOD_CHAIN",
    assetTypes: ["TOKEN"],
    maxAgeHours: null,
    minLiquidityUsd: null,
    minVolumeUsd: null,
    minVolumeGrowthPct: null,
    minHolderGrowthPct: null,
    requireWalletAccumulation: false,
    signals: ["VOLUME_GROWTH"],
    weights: { VOLUME_GROWTH: 100 },
    scope: {
      chainId: 4663,
      venueId: "uniswap-v3",
      poolId: v3,
      asset,
      window: "1h",
      pairLabel: "AAA/USDG",
      href: `/discovery/markets/4663/uniswap-v3/${v3}`,
    },
  });
  const signal: AgentSignal = {
    id: "signal",
    runId: "run",
    agentId: "agent",
    type: "VOLUME_GROWTH",
    value: null,
    normalizedScore: 0,
    weight: 100,
    available: false,
    evidence: { missing: true, volumeUsd: 0 },
    observedAt: "2026-01-01T00:00:00.000Z",
    source: "pool-watcher-fixture",
    subjectRef: asset,
  };
  const suggestion = toStrategySuggestion({
    ranked: {
      observation: observation(),
      signals: [signal],
      score: 80,
      action: "OPPORTUNITY",
      reasoning: { opportunityScore: 80, headline: "Fixture", reasons: ["Fixture observation."], missing: [], evidence: [signal] },
    },
    strategy,
    agentId: "agent",
    runId: "run",
    strategyType: "MOMENTUM_SCOUT",
    now: new Date("2026-01-01T00:00:00.000Z"),
  });
  assert.ok(suggestion);
  assert.equal(suggestion.signalData.marketKey, `4663:uniswap-v3:${v3}`);
  assert.equal(suggestion.signalData.coverage, "unavailable");
  assert.equal((suggestion.signalData.metrics as { volumeUsd: number | null }).volumeUsd, null);
  assert.equal(suggestion.pairId, null);
  assert.equal(resultHandoff({
    id: suggestion.id,
    kind: "suggestion",
    baseToken: suggestion.baseToken,
    quoteAsset: suggestion.quoteAsset,
    pairId: suggestion.pairId,
    evidence: suggestion.signalData,
  }).marketHref, `/discovery/markets/4663/uniswap-v3/${v3}`);
  assert.equal((suggestion.signalData.signals as { available: boolean }[])[0]?.available, false);

  const seed = poolWatcherCreateSeed({
    requested: "pool-watcher",
    templateId: "momentum-scout",
    marketKey: `4663:uniswap-v3:${v3}`,
    asset,
    quote,
    pairLabel: "AAA/USDG",
    window: "1h",
  });
  assert.ok(seed);
  assert.equal(seed.templateId, "momentum-scout");
  const scope = parseMarketScope(seed.instructions);
  assert.equal(scope?.venueId, "uniswap-v3");
  assert.equal(scope?.poolId, v3);
  assert.equal(scope?.href, `/discovery/markets/4663/uniswap-v3/${v3}`);
  assert.equal(seed.instructions.includes(manager), false);

  const refused = poolWatcherCreateSeed({
    requested: "pool-watcher",
    templateId: "momentum-scout",
    marketKey: "not-a-key",
    asset,
    quote,
    pairLabel: "AAA/USDG",
    window: "1h",
  });
  assert.ok(refused);
  assert.equal(refused.instructions.includes("Attached market:"), false);
  assert.match(refused.notice ?? "", /not attached/);

  const missing = describeTerminalWhyNow(undefined, undefined);
  assert.match(missing.whatHappened.join(" "), /unavailable/i);
  assert.doesNotMatch(missing.whatHappened.join(" "), /\b0\b/);
  const partial = describeTerminalWhyNow({
    m5: window({ coverage: "incomplete", priceChangePct: "12.5", trades: 0, volumeQuote: "0" }),
    h1: window(),
  }, { lastSwapAt: null, metricsAsOf: null });
  assert.doesNotMatch(partial.whatHappened.join(" "), /12\.5/);
  assert.doesNotMatch(partial.whatHappened.join(" "), /\b0\b/);
  const ready = describeTerminalWhyNow({
    m5: window({ coverage: "complete", volumeQuote: "4", trades: 2, priceChangePct: "1.5", reason: null }),
    h1: window(),
  }, { lastSwapAt: "2026-01-01T00:00:00.000Z", metricsAsOf: null });
  assert.match(ready.whatHappened.join(" "), /quote volume 4/);
  assert.match(ready.whatHappened.join(" "), /price change 1\.5%/);
  assert.doesNotMatch(ready.whatHappened.join(" "), /1h quote volume/);

  const watchlist = read("lib/terminal/watchlist.ts");
  const watchlistPage = read("app/(public)/discovery/watchlist/page.tsx");
  assert.match(watchlist, /pairfi\.discovery\.watchlist\.v1\./);
  assert.doesNotMatch(watchlist, /pool-watcher/);
  assert.doesNotMatch(watchlistPage, /pool-watcher/);
  assert.doesNotMatch(read("lib/agents/pool-watcher.ts"), /pairfi\.discovery\.watchlist/);
  const db = read("lib/agents/db.ts");
  assert.match(db, /pairfi_discovery/);
  assert.match(db, /pairfi_native_46630/);
  assert.match(db, /Agents database must be separate from native and discovery storage/);
  assert.match(read("lib/intel/report-contract.ts"), /uniswap-v3/);
  assert.doesNotMatch(read("components/terminal/ask-panel.tsx"), /Ask unavailable for this venue/);
  assert.doesNotMatch(read("components/terminal/ask-panel.tsx"), /data-ask-unavailable/);

  console.log("PASS pool watcher alias, evidence deep-link, unavailable metrics, Why Now windows, watchlist boundary");
}

main();
