/**
 * New Launch Filter alias, scope, and evidence. Fixture data only. No database socket.
 *
 * Run: node --import tsx scripts/validate-new-launch-filter.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  newLaunchFilterCreateHref,
  newLaunchFilterCreateSeed,
  newLaunchFilterEvidenceFromSignals,
  resolveProductTemplateId,
} from "../lib/agents/new-launch-filter";
import { notificationTarget, resolveAgentTemplateId } from "../lib/agents/pool-watcher";
import { toStrategySuggestion } from "../lib/agents/strategy/suggest";
import type { ChainObservation } from "../lib/agents/strategy/observations";
import { withExecutionDefaults, type AgentSignal } from "../lib/agents/strategy/types";
import { discoveryMarketHrefFrom, parseMarketKey } from "../lib/terminal/market-ref";
import { parseMarketScope } from "../lib/terminal/market-scope";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const asset = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const quote = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const v2 = "0x1111111111111111111111111111111111111111";
const v3 = "0x3333333333333333333333333333333333333333";
const manager = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

function observation(poolId: string, venueId: string): ChainObservation {
  return {
    id: "fixture-launch",
    chainId: 4663,
    universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN",
    subjectRef: asset,
    symbol: "AAA",
    name: "Fixture",
    assetType: "TOKEN",
    observedAt: "2026-01-01T00:00:00.000Z",
    source: "new-launch-filter-fixture",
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
    poolAddress: poolId,
    venueId,
    poolId,
    window: "24h",
    evidence: {},
  };
}

function signal(over: Partial<AgentSignal> = {}): AgentSignal {
  return {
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
    source: "new-launch-filter-fixture",
    subjectRef: asset,
    ...over,
  };
}

function strategy(venueId: string, poolId: string) {
  return withExecutionDefaults({
    universe: "ROBINHOOD_CHAIN",
    assetTypes: ["TOKEN"],
    maxAgeHours: 72,
    minLiquidityUsd: 25000,
    minVolumeUsd: 5000,
    minVolumeGrowthPct: 20,
    minHolderGrowthPct: 10,
    requireWalletAccumulation: false,
    signals: ["VOLUME_GROWTH"],
    weights: { VOLUME_GROWTH: 100 },
    scope: {
      chainId: 4663,
      venueId,
      poolId,
      asset,
      window: "24h",
      pairLabel: "AAA/USDG",
      href: `/discovery/markets/4663/${venueId}/${poolId}`,
    },
  });
}

function main() {
  assert.equal(resolveProductTemplateId("new-launch-filter"), "new-launch-hunter");
  assert.equal(resolveProductTemplateId("new-launch-hunter"), "new-launch-hunter");
  assert.equal(resolveProductTemplateId("pool-watcher"), "momentum-scout");
  assert.equal(resolveAgentTemplateId("new-launch-filter"), undefined);
  assert.equal(resolveAgentTemplateId("pool-watcher"), "momentum-scout");

  for (const [venueId, poolId] of [["uniswap-v2", v2], ["uniswap-v3", v3]] as const) {
    const key = `4663:${venueId}:${poolId}`;
    const href = newLaunchFilterCreateHref({ marketKey: key, asset, quote, pairLabel: "AAA/USDG" });
    const params = new URL(href, "http://local").searchParams;
    assert.equal(params.get("template"), "new-launch-filter");
    assert.equal(params.get("window"), "24h");
    assert.equal(params.get("marketKey"), key);
    const seed = newLaunchFilterCreateSeed({
      requested: "new-launch-filter",
      templateId: "new-launch-hunter",
      marketKey: key,
      asset,
      quote,
      pairLabel: "AAA/USDG",
    });
    assert.ok(seed);
    assert.equal(seed.templateId, "new-launch-hunter");
    assert.equal(seed.name, "New Launch Filter");
    const scope = parseMarketScope(seed.instructions);
    assert.equal(scope?.venueId, venueId);
    assert.equal(scope?.poolId, poolId);
    assert.equal(scope?.window, "24h");
    assert.equal(scope?.href, discoveryMarketHrefFrom(key));
    assert.equal(parseMarketKey(key)?.marketKey, key);
    assert.match(seed.notice ?? "", /not Pool Watcher/);
    assert.match(seed.notice ?? "", /bonding-curve/);
    assert.doesNotMatch(seed.instructions, /Pons|pons/);
  }

  const refused = newLaunchFilterCreateSeed({
    requested: "new-launch-filter",
    templateId: "new-launch-hunter",
    marketKey: "not-a-key",
    asset,
    quote,
    pairLabel: "AAA/USDG",
  });
  assert.ok(refused);
  assert.equal(refused.instructions.includes("Attached market:"), false);
  assert.match(refused.notice ?? "", /not attached/);

  const four = newLaunchFilterCreateSeed({
    requested: "new-launch-filter",
    templateId: "new-launch-hunter",
    marketKey: `4663:uniswap-v2:${v2}:${manager}`,
    asset,
    quote,
    pairLabel: "AAA/USDG",
  });
  assert.ok(four);
  assert.equal(four.instructions.includes("Attached market:"), false);
  assert.equal(four.instructions.includes(manager), false);

  const unavailable = newLaunchFilterEvidenceFromSignals({
    chainId: 4663,
    venueId: "uniswap-v3",
    poolId: v3,
    window: "24h",
    signals: [{ type: "VOLUME_GROWTH", available: false, evidence: { volumeUsd: 0, liquidityUsd: 0, trades: 0 } }],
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
  assert.equal(unavailable.agentLogicVersion, "new-launch-filter.v1");
  assert.equal(unavailable.ruleSetId, "new-launch-hunter");
  assert.equal(unavailable.marketKey, `4663:uniswap-v3:${v3}`);
  assert.equal(notificationTarget(unavailable, "/agents/my/agent?suggestion=fixture"), `/discovery/markets/4663/uniswap-v3/${v3}`);

  const measured = newLaunchFilterEvidenceFromSignals({
    chainId: 4663,
    venueId: "uniswap-v2",
    poolId: v2,
    window: "24h",
    signals: [
      { type: "VOLUME_GROWTH", available: true, evidence: { volumeUsd: 10 } },
      { type: "LIQUIDITY_HEALTH", available: false, evidence: { liquidityUsd: 0 } },
    ],
  });
  assert.ok(measured);
  assert.equal(measured.coverage, "complete");
  assert.equal(measured.metrics.volumeUsd, 10);
  assert.equal(measured.metrics.liquidityUsd, null);
  assert.equal(measured.metrics.trades, null);
  assert.equal(measured.metrics.volumeQuote, null);
  assert.equal(measured.metrics.priceChangePct, null);
  assert.equal(measured.ruleSetId, "new-launch-hunter");
  assert.equal(measured.agentLogicVersion, "new-launch-filter.v1");
  assert.equal(discoveryMarketHrefFrom(measured.marketKey), `/discovery/markets/4663/uniswap-v2/${v2}`);

  const launchSuggestion = toStrategySuggestion({
    ranked: {
      observation: observation(v3, "uniswap-v3"),
      signals: [signal()],
      score: 80,
      action: "OPPORTUNITY",
      reasoning: { opportunityScore: 80, headline: "Fixture", reasons: ["Fixture observation."], missing: [], evidence: [signal()] },
    },
    strategy: strategy("uniswap-v3", v3),
    agentId: "agent",
    runId: "run",
    strategyType: "NEW_LAUNCH_HUNTER",
    now: new Date("2026-01-01T00:00:00.000Z"),
  });
  assert.ok(launchSuggestion);
  assert.equal(launchSuggestion.signalData.marketKey, `4663:uniswap-v3:${v3}`);
  assert.equal(launchSuggestion.signalData.coverage, "unavailable");
  assert.equal(launchSuggestion.signalData.agentLogicVersion, "new-launch-filter.v1");
  assert.equal(launchSuggestion.signalData.ruleSetId, "new-launch-hunter");
  assert.equal((launchSuggestion.signalData.metrics as { volumeUsd: number | null }).volumeUsd, null);
  assert.equal(launchSuggestion.pairId, null);

  const momentum = toStrategySuggestion({
    ranked: {
      observation: observation(v2, "uniswap-v2"),
      signals: [signal()],
      score: 80,
      action: "OPPORTUNITY",
      reasoning: { opportunityScore: 80, headline: "Fixture", reasons: ["Fixture observation."], missing: [], evidence: [signal()] },
    },
    strategy: strategy("uniswap-v2", v2),
    agentId: "agent",
    runId: "run",
    strategyType: "MOMENTUM_SCOUT",
    now: new Date("2026-01-01T00:00:00.000Z"),
  });
  assert.ok(momentum);
  assert.equal(momentum.signalData.agentLogicVersion, "pool-watcher.v1");
  assert.equal(momentum.signalData.ruleSetId, "momentum-scout");
  assert.equal((momentum.signalData.metrics as { volumeUsd: number | null }).volumeUsd, null);

  const watchlist = read("lib/terminal/watchlist.ts");
  assert.match(watchlist, /pairfi\.discovery\.watchlist\.v1\./);
  assert.doesNotMatch(watchlist, /new-launch-filter/);
  assert.doesNotMatch(read("lib/agents/new-launch-filter.ts"), /pairfi\.discovery\.watchlist/);
  assert.doesNotMatch(read("lib/agents/pool-watcher.ts"), /new-launch-filter/);
  assert.match(read("components/terminal/market-screener-model.ts"), /New launches/);
  assert.match(read("components/terminal/market-screener-model.ts"), /not a bonding-curve board/);
  assert.doesNotMatch(read("components/terminal/hunter-panels.tsx"), /Pons|pons/);
  assert.match(read("components/agents/agents-directory.tsx"), /template=new-launch-filter/);

  console.log("PASS new launch filter alias, scope round-trip, null metrics, watchlist boundary");
}

main();
