/**
 * Saved scope and strategy config must constrain observation, score, and suggestions.
 * In-memory fixtures only. This script does not call Agents, Discovery, or Native services.
 */
import assert from "node:assert/strict";
import { createAgent } from "../lib/agents/definitions/service";
import { createAgentOwnerId } from "../lib/agents/definitions/owner-id";
import { getTemplate } from "../lib/agents/definitions/templates";
import type { AgentDefinitionRecord } from "../lib/agents/definitions/types";
import type { StrategyConfig } from "../lib/agents/definitions/strategy";
import { createMemoryAgentDefinitionStore } from "../lib/agents/definitions/store";
import { createRobinhoodObservationProvider } from "../lib/agents/strategy/chain-provider";
import { strategyConfigFromCompiled, strategyDefinitionFromRecord } from "../lib/agents/strategy/from-definition";
import { createStrategyScheduler } from "../lib/agents/strategy/index";
import { blankObservationQuery, createMockObservationProvider, observationQuery, type ChainObservation } from "../lib/agents/strategy/observations";
import { scoreSignals } from "../lib/agents/strategy/score";
import { buildSignals } from "../lib/agents/strategy/signals";
import { MemoryStrategyStore } from "../lib/agents/strategy/store";
import { StrategyRejectedError } from "../lib/agents/strategy/types";
import { marketScope, parseMarketScope, withMarketScope, type MarketScope } from "../lib/terminal/market-scope";
import { presetDraft } from "../lib/terminal/watches";

const now = new Date("2026-10-18T12:00:00.000Z");
const ASSET_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ASSET_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ASSET_C = "0xdddddddddddddddddddddddddddddddddddddddd";
const QUOTE = "0xcccccccccccccccccccccccccccccccccccccccc";
const OWNER = createAgentOwnerId();

globalThis.fetch = async () => {
  throw new Error("remote contact");
};

function scopeFor(asset: string, poolId: string, window: MarketScope["window"], venueId = "uniswap-v2"): MarketScope {
  const scope = marketScope({
    chainId: 4663,
    asset,
    venueId,
    poolId,
    pairLabel: `${poolId}/USD`,
    href: `/discovery/markets/4663/${venueId}/${poolId}`,
    window,
  });
  if (!scope) throw new Error("fixture scope was not executable");
  return scope;
}

function observation(overrides: Partial<ChainObservation> & Pick<ChainObservation, "id" | "subjectRef">): ChainObservation {
  return {
    chainId: 4663,
    universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN",
    symbol: "AAA",
    name: "Market A",
    assetType: "TOKEN",
    observedAt: now.toISOString(),
    source: "saved-scope-fixture",
    ageHours: 30,
    liquidityUsd: 40_000,
    volumeUsd: 20_000,
    volumeGrowthPct: 60,
    holderCount: 40,
    holderGrowthPct: 12,
    transferCount: 20,
    transferVelocity: 20,
    buyCount: 8,
    sellCount: 6,
    whaleAccumulationWallets: 1,
    whaleDistributionWallets: 0,
    walletActivitySpike: false,
    listedOnPairFi: true,
    quoteAsset: QUOTE,
    quoteSymbol: "USDG",
    creator: QUOTE,
    poolAddress: null,
    venueId: "uniswap-v2",
    poolId: "pool-a",
    window: "24h",
    evidence: {},
    ...overrides,
  };
}

async function save(instructions: string, strategyConfig: StrategyConfig, name: string, templateId: AgentDefinitionRecord["template"] = "momentum-scout") {
  return createAgent(createMemoryAgentDefinitionStore(), {
    ownerId: OWNER,
    templateId,
    name,
    instructions,
    strategyConfig,
    schedulePreset: "hourly",
    enabled: true,
    ownerWallet: null,
  }, { now, id: name });
}

async function run(record: AgentDefinitionRecord, rows: ChainObservation[]) {
  const definition = strategyDefinitionFromRecord(record);
  const store = new MemoryStrategyStore();
  await store.saveDefinition(definition);
  const scheduler = createStrategyScheduler({
    store,
    provider: createMockObservationProvider(rows),
    gateway: { async submit() { throw new Error("proposal not expected"); } },
    now: () => now,
  });
  const completed = await scheduler.runNow(definition.id);
  return { definition, completed, suggestions: await store.listSuggestions(definition.id) };
}

async function main() {
  const momentum = getTemplate("momentum-scout");
  const marketA = scopeFor(ASSET_A, "pool-a", "24h");
  const marketC = scopeFor(ASSET_C, "pool-c", "1h", "uniswap-v4");
  const preset = presetDraft("momentum", marketA);
  assert.equal(preset.ok, true);
  if (!preset.ok) return;
  const saved = await save(preset.draft.instructions, preset.draft.strategyConfig, preset.draft.name);
  const scoped = await run(saved, [
    observation({ id: "market-a", subjectRef: ASSET_A, symbol: "AAA", poolId: "pool-a", volumeGrowthPct: 60, liquidityUsd: 40_000, volumeUsd: 20_000 }),
    observation({
      id: "market-b",
      subjectRef: ASSET_B,
      symbol: "BBB",
      name: "Market B",
      venueId: "uniswap-v4",
      poolId: "pool-b",
      volumeGrowthPct: 400,
      liquidityUsd: 900_000,
      volumeUsd: 500_000,
      buyCount: 90,
      sellCount: 1,
      transferVelocity: 95,
    }),
  ]);
  const queryA = observationQuery(scoped.definition.compiled, now);
  assert.equal(queryA.chainId, 4663);
  assert.equal(queryA.venueId, "uniswap-v2");
  assert.equal(queryA.poolId, "pool-a");
  assert.equal(queryA.asset, ASSET_A);
  assert.equal(queryA.window, "24h");
  assert.equal(queryA.confidenceThreshold, momentum.strategyConfig.confidenceThreshold);
  assert.equal(scoped.completed.status, "COMPLETED");
  assert.equal(scoped.completed.scannedCount, 1);
  assert.equal(scoped.suggestions.length, 1);
  assert.equal(scoped.suggestions[0]?.subjectRef, ASSET_A);
  assert.equal(scoped.suggestions.some((item) => item.subjectRef === ASSET_B), false);
  const execution = scoped.suggestions[0]?.signalData.execution as { poolId: string; window: string; confidenceThreshold: number };
  assert.equal(execution.poolId, "pool-a");
  assert.equal(execution.window, "24h");
  assert.equal(execution.confidenceThreshold, 65);

  const open = await save(momentum.instructions, momentum.strategyConfig, "Open momentum");
  const openRun = await run(open, [
    observation({ id: "market-a", subjectRef: ASSET_A, symbol: "AAA", poolId: "pool-a" }),
    observation({
      id: "market-b",
      subjectRef: ASSET_B,
      symbol: "BBB",
      venueId: "uniswap-v4",
      poolId: "pool-b",
      volumeGrowthPct: 400,
      liquidityUsd: 900_000,
      volumeUsd: 500_000,
      buyCount: 90,
      sellCount: 1,
      transferVelocity: 95,
    }),
  ]);
  assert.equal(openRun.suggestions.length, 2);
  const scoreA = openRun.suggestions.find((item) => item.subjectRef === ASSET_A)?.score ?? 0;
  const scoreB = openRun.suggestions.find((item) => item.subjectRef === ASSET_B)?.score ?? 0;
  assert.ok(scoreB > scoreA, `unscoped Market B score ${scoreB} should exceed Market A score ${scoreA}`);

  const hour = await save(withMarketScope(momentum.instructions, marketC), momentum.strategyConfig, "Hour scope");
  const queryC = observationQuery(strategyDefinitionFromRecord(hour).compiled, now);
  assert.notDeepEqual(queryA, queryC);
  assert.equal(queryC.window, "1h");
  assert.equal(queryC.poolId, "pool-c");
  assert.equal(queryC.asset, ASSET_C);
  assert.equal(queryC.venueId, "uniswap-v4");
  const windowed = await run(hour, [
    observation({ id: "hour", subjectRef: ASSET_C, symbol: "HOUR", venueId: "uniswap-v4", poolId: "pool-c", window: "1h", volumeGrowthPct: 70 }),
    observation({ id: "day", subjectRef: ASSET_C, symbol: "DAY", venueId: "uniswap-v4", poolId: "pool-c", window: "24h", volumeGrowthPct: 400 }),
  ]);
  assert.equal(windowed.suggestions.length, 1);
  assert.equal(windowed.suggestions[0]?.baseSymbol, "HOUR");

  const agedConfig: StrategyConfig = { ...momentum.strategyConfig, ageRange: { minHours: 48, maxHours: 200 } };
  const aged = await save(momentum.instructions, agedConfig, "Minimum age");
  assert.equal(strategyDefinitionFromRecord(aged).compiled.minAgeHours, 48);
  assert.equal(observationQuery(strategyDefinitionFromRecord(aged).compiled, now).minAgeHours, 48);
  const ageRun = await run(aged, [
    observation({ id: "young", subjectRef: ASSET_A, symbol: "YOUNG", ageHours: 2, volumeGrowthPct: 400, liquidityUsd: 900_000, buyCount: 90, sellCount: 1, transferVelocity: 95 }),
    observation({ id: "old", subjectRef: ASSET_B, symbol: "OLD", venueId: "uniswap-v4", poolId: "pool-b", ageHours: 100, volumeGrowthPct: 60 }),
  ]);
  assert.equal(ageRun.suggestions.map((item) => item.baseSymbol).join(","), "OLD");

  const pairedConfig: StrategyConfig = { ...momentum.strategyConfig, pairAvailability: "paired" };
  const paired = await save(momentum.instructions, pairedConfig, "Paired only");
  assert.equal(strategyDefinitionFromRecord(paired).compiled.pairAvailability, "paired");
  const pairRun = await run(paired, [
    observation({ id: "bare", subjectRef: ASSET_A, symbol: "BARE", quoteAsset: null, volumeGrowthPct: 400, liquidityUsd: 900_000, buyCount: 90, sellCount: 1, transferVelocity: 95 }),
    observation({ id: "paired", subjectRef: ASSET_B, symbol: "PAIRED", venueId: "uniswap-v4", poolId: "pool-b", quoteAsset: QUOTE }),
  ]);
  assert.equal(pairRun.suggestions.map((item) => item.baseSymbol).join(","), "PAIRED");

  const missingConfig: StrategyConfig = { ...momentum.strategyConfig, pairFiMarket: "missing" };
  const missing = await save(momentum.instructions, missingConfig, "PairFi missing");
  assert.equal(strategyDefinitionFromRecord(missing).compiled.pairFiMarket, "missing");
  const marketRun = await run(missing, [
    observation({ id: "listed", subjectRef: ASSET_A, symbol: "LISTED", listedOnPairFi: true, volumeGrowthPct: 400, liquidityUsd: 900_000, buyCount: 90, sellCount: 1, transferVelocity: 95 }),
    observation({ id: "absent", subjectRef: ASSET_B, symbol: "ABSENT", venueId: "uniswap-v4", poolId: "pool-b", listedOnPairFi: false }),
  ]);
  assert.equal(marketRun.suggestions.map((item) => item.baseSymbol).join(","), "ABSENT");

  const strictConfig: StrategyConfig = { ...momentum.strategyConfig, confidenceThreshold: 90 };
  const strict = await save(momentum.instructions, strictConfig, "High confidence");
  const strictDefinition = strategyDefinitionFromRecord(strict);
  assert.equal(strictDefinition.compiled.confidenceThreshold, 90);
  const partial = observation({
    id: "partial",
    subjectRef: ASSET_A,
    symbol: "PARTIAL",
    volumeGrowthPct: 400,
    liquidityUsd: null,
    buyCount: null,
    sellCount: null,
    transferVelocity: null,
  });
  const complete = observation({ id: "complete", subjectRef: ASSET_B, symbol: "COMPLETE", venueId: "uniswap-v4", poolId: "pool-b" });
  const partialSignals = buildSignals({ observation: partial, strategy: strictDefinition.compiled, runId: "run", agentId: strict.id, idFor: (type) => type });
  const completeSignals = buildSignals({ observation: complete, strategy: strictDefinition.compiled, runId: "run", agentId: strict.id, idFor: (type) => type });
  const partialScore = scoreSignals(partialSignals) ?? 0;
  const completeScore = scoreSignals(completeSignals) ?? 0;
  assert.ok(partialScore > completeScore);
  const confidenceRun = await run(strict, [partial, complete]);
  assert.equal(confidenceRun.suggestions.map((item) => item.baseSymbol).join(","), "COMPLETE");
  assert.equal(confidenceRun.completed.proposalCount, 0);

  const carried = strategyConfigFromCompiled(scoped.definition.compiled);
  assert.equal(carried.confidenceThreshold, 65);
  assert.equal(carried.pairAvailability, "any");
  assert.equal(carried.pairFiMarket, "any");
  assert.equal(carried.ageRange.minHours, null);
  assert.equal(carried.minimumLiquidityUsd, momentum.strategyConfig.minimumLiquidityUsd);
  assert.equal(carried.volumeGrowthPercent, momentum.strategyConfig.volumeGrowthPercent);

  const legacy = "Attached market: chain 4663; asset " + ASSET_A + "; venue uniswap-v2; market pool-a; pair pool-a/USD; open /discovery/markets/4663/uniswap-v2/pool-a.";
  assert.equal(parseMarketScope(legacy)?.window, "24h");
  const legacySaved = await save(`${legacy}\n${momentum.instructions}`, momentum.strategyConfig, "Legacy scope");
  assert.equal(observationQuery(strategyDefinitionFromRecord(legacySaved).compiled, now).window, "24h");

  const store = createMemoryAgentDefinitionStore();
  await assert.rejects(save(momentum.instructions, { ...momentum.strategyConfig, assetCategory: "stablecoin" }, "Stablecoin"), /Stablecoin/);
  await assert.rejects(save(momentum.instructions, { ...momentum.strategyConfig, pairAvailability: "unpaired", pairFiMarket: "exists" }, "Contradiction"), /existing PairFi market/);
  await assert.rejects(save(momentum.instructions, { ...momentum.strategyConfig, assetCategory: "new_launch", ageRange: { minHours: null, maxHours: null } }, "Unbounded launch"), /maximum age/);
  const broken = `Attached market: chain 4663; asset ${ASSET_A}; venue uniswap-v2; market pool-a; pair pool-a/USD; window 2h; open /discovery/markets/4663/uniswap-v2/pool-a.`;
  await assert.rejects(save(`${broken}\n${momentum.instructions}`, momentum.strategyConfig, "Bad window"), /not executable/);
  const whale = getTemplate("whale-watcher");
  await assert.rejects(save(withMarketScope(whale.instructions, marketC), whale.strategyConfig, "Holder window", "whale-watcher"), /Wallet accumulation|24h window/);
  await assert.rejects(
    save(withMarketScope(momentum.instructions, marketC), { ...momentum.strategyConfig, holderGrowthPercent: 10, walletAccumulation: false }, "Holder on 1h"),
    /24h window/,
  );
  assert.equal((await store.listDefinitions(OWNER)).length, 0);
  const bypass = { ...saved, id: "bypass", strategyConfig: { ...saved.strategyConfig, assetCategory: "stablecoin" as const } };
  assert.throws(() => strategyDefinitionFromRecord(bypass), StrategyRejectedError);

  const token = "0x1111111111111111111111111111111111111111";
  const quote = "0x2222222222222222222222222222222222222222";
  const asset = {
    chainId: 4663, token, sourceType: "ROBINHOOD_V2" as const, sources: ["ROBINHOOD_V2" as const], symbol: "WIN", name: "Window",
    firstSeenAt: now.toISOString(), observedAt: now.toISOString(), priceUsd: "1", volumeUsd: "10", liquidityUsd: "100000",
    transferCount: 1, holderCount: 2, pairFiNative: false, category: null, lastActivityAt: now.toISOString(),
    metadata: { symbolReliable: true, concentrationAvailable: false },
  };
  const pool = {
    chainId: 4663, poolId: "pool-win", poolAddress: null, sourceType: "ROBINHOOD_V2" as const, venue: "uniswap-v2",
    baseToken: token, quoteToken: quote, baseSymbol: "WIN", quoteSymbol: "USDG", observedAt: now.toISOString(),
    price: "1", priceUsd: "1", volumeUsd: "10", liquidityUsd: "100000", trades: 2, ageSeconds: 3600, lastActivityAt: now.toISOString(), poolCreatedAt: now.toISOString(), metadata: {},
  };
  const windowMetric = (percent: string, volume: string) => ({
    vsPrevious: { volumeUsd: { percent: { availability: "available", value: percent } } },
    current: { metrics: { volumeUsd: { value: volume } } },
  });
  const api = {
    async listCandidateAssets() { return [asset]; },
    async getAssetObservation() { return asset; },
    async getPoolObservations() { return [pool]; },
    async getWalletObservations() { return []; },
    async getHolderTrend() { return { chainId: 4663, token, holderCount: 2, growth: 1, growthPercent: 10, snapshotTime: now.toISOString(), concentration: { available: false, top10: null, top20: null, reason: null } }; },
    async getTransferActivity() { return { chainId: 4663, token, transferCount: 1, completeness: "partial" as const }; },
    async getPairFiMarketState() { return { token, listed: false, status: null }; },
    async getMarketIntelligence() {
      return { markets: [{ market: { assetSide: "base" }, windows: { "1h": windowMetric("80", "1000"), "24h": windowMetric("1", "9000") } }] };
    },
  };
  const provider = createRobinhoodObservationProvider(api as never);
  const hourBatch = await provider.load(blankObservationQuery(now.toISOString(), { window: "1h", assetTypes: ["TOKEN"] }));
  const dayBatch = await provider.load(blankObservationQuery(now.toISOString(), { window: "24h", assetTypes: ["TOKEN"] }));
  assert.equal(hourBatch.observations[0]?.volumeGrowthPct, 80);
  assert.equal(hourBatch.observations[0]?.window, "1h");
  assert.equal(dayBatch.observations[0]?.volumeGrowthPct, 1);
  assert.equal(dayBatch.observations[0]?.window, "24h");
  assert.equal((hourBatch.observations[0]?.evidence.appliedScope as { window: string }).window, "1h");

  console.log("saved scope and config execution: ok");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
