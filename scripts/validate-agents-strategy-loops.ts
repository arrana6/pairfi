import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { agentsDatabase, setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { setAgentsChainReaderForTests } from "../lib/agents/live/service";
import { setNativeCatalogForTests } from "../lib/agents/live/native-catalog";
import type { ChainRead } from "../lib/agents/live/builder/chain-reader";
import { compileInstructions, compileStrategy, inferStrategyType } from "../lib/agents/strategy/compile";
import { blankObservationQuery, createMockObservationProvider, createPendingRobinhoodObservationAdapter, type ChainObservation, type ObservationBatch } from "../lib/agents/strategy/observations";
import { createPairBuilderGateway } from "../lib/agents/strategy/proposals";
import { explainOpportunity } from "../lib/agents/strategy/reasoning";
import { scoreSignals } from "../lib/agents/strategy/score";
import { buildSignals } from "../lib/agents/strategy/signals";
import { createStrategyScheduler } from "../lib/agents/strategy/index";
import { MemoryStrategyStore } from "../lib/agents/strategy/store";
import { STRATEGY_TEMPLATES } from "../lib/agents/strategy/templates";
import { validateCompiledStrategy } from "../lib/agents/strategy/schema";
import {
  ACTIVITY_TYPES,
  AgentBusyError,
  SCHEDULE_PRESETS,
  SIGNAL_TYPES,
  STRATEGY_EXECUTION,
  STRATEGY_TYPES,
  type SchedulePreset,
  type StrategyType,
} from "../lib/agents/strategy/types";

const now = new Date("2026-10-05T15:00:00.000Z");
const token = "0x1111111111111111111111111111111111111111";
const quote = "0x2222222222222222222222222222222222222222";
const creator = "0x3333333333333333333333333333333333333333";
const example = "Find new Robinhood Chain tokens with increasing volume, growing holders and healthy liquidity.";
const rwaInstructions =
  "Continuously scan Robinhood Chain for RWA/tokenized-stock assets showing increasing volume, holder growth, healthy liquidity and unusual wallet accumulation.";

function clock(start: Date) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms;
    },
  };
}

function observation(overrides: Partial<ChainObservation> = {}): ChainObservation {
  return {
    id: "obs-rwa",
    chainId: 46630,
    universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN",
    subjectRef: token,
    symbol: "rTSLA",
    name: "Tokenized Tesla",
    assetType: "RWA",
    observedAt: now.toISOString(),
    source: "mock-robinhood-observations",
    ageHours: 20,
    liquidityUsd: 80_000,
    volumeUsd: 40_000,
    volumeGrowthPct: 48,
    holderCount: 120,
    holderGrowthPct: 18,
    transferCount: 40,
    transferVelocity: 55,
    buyCount: 30,
    sellCount: 10,
    whaleAccumulationWallets: 3,
    whaleDistributionWallets: 0,
    walletActivitySpike: true,
    listedOnPairFi: false,
    quoteAsset: quote,
    quoteSymbol: "USDG",
    creator,
    poolAddress: null,
    evidence: { window: "24h" },
    ...overrides,
  };
}

function schedulerFor(observations: ChainObservation[], time = clock(now)) {
  const store = new MemoryStrategyStore();
  const provider = createMockObservationProvider(observations);
  const gateway = {
    async submit(input: { suggestion: { id: string }; agentId: string; runId: string; now: Date }) {
      return {
        id: `proposal-${input.suggestion.id}`,
        suggestionId: input.suggestion.id,
        agentId: input.agentId,
        runId: input.runId,
        status: "AWAITING_APPROVAL",
        approvalPolicy: "HUMAN_REVIEW" as const,
        executedTxHash: null,
        creatorMustSign: true as const,
        autoSubmit: false as const,
        agentWallet: null,
        createdAt: input.now.toISOString(),
      };
    },
  };
  const scheduler = createStrategyScheduler({ store, provider, gateway, now: time.now, backoffMs: () => 0 });
  return { store, scheduler, time, gateway };
}

async function main() {
const compiled = compileInstructions(example);
if (!compiled.ok) throw new Error(compiled.reason);
assert.equal(inferStrategyType(example), "NEW_LAUNCH_HUNTER");
assert.deepEqual(
  {
    universe: compiled.strategy.universe,
    assetTypes: compiled.strategy.assetTypes,
    maxAgeHours: compiled.strategy.maxAgeHours,
    minLiquidityUsd: compiled.strategy.minLiquidityUsd,
    minVolumeUsd: compiled.strategy.minVolumeUsd,
    minVolumeGrowthPct: compiled.strategy.minVolumeGrowthPct,
    minHolderGrowthPct: compiled.strategy.minHolderGrowthPct,
    requireWalletAccumulation: compiled.strategy.requireWalletAccumulation,
  },
  {
    universe: "ROBINHOOD_CHAIN",
    assetTypes: ["TOKEN"],
    maxAgeHours: 72,
    minLiquidityUsd: 25000,
    minVolumeUsd: 10000,
    minVolumeGrowthPct: 30,
    minHolderGrowthPct: 10,
    requireWalletAccumulation: true,
  },
);
assert.equal(validateCompiledStrategy(compiled.strategy).ok, true);
assert.equal(validateCompiledStrategy({ ...compiled.strategy, sql: "select * from tokens" }).ok, false);

for (const instructions of [
  "Find tokens; SELECT symbol FROM tokens WHERE volume > 0",
  "Find tokens and then eval(process.env.SECRET)",
  "Find tokens `curl https://rpc.example`",
  "Find tokens then eth_sendTransaction to the pool",
]) {
  const rejected = compileStrategy({ strategyType: "CUSTOM", instructions });
  assert.equal(rejected.ok, false, instructions);
}

for (const strategyType of STRATEGY_TYPES) {
  const instructions =
    strategyType === "CUSTOM"
      ? "Watch Robinhood Chain wallets with unusual wallet activity and transfer velocity."
      : strategyType === "RWA_SCOUT"
        ? rwaInstructions
        : `Use the ${strategyType} template on Robinhood Chain with healthy liquidity and increasing volume.`;
  const result = compileStrategy({ strategyType, instructions });
  assert.equal(result.ok, true, strategyType);
  if (!result.ok) continue;
  if (strategyType !== "CUSTOM") {
    assert.deepEqual(result.strategy.signals, STRATEGY_TEMPLATES[strategyType].signals);
  } else {
    assert.ok(result.strategy.signals.includes("WALLET_ACTIVITY_SPIKE"));
  }
  assert.equal(result.strategy.universe, "ROBINHOOD_CHAIN");
  assert.equal(validateCompiledStrategy(result.strategy).ok, true);
}

const template = STRATEGY_TEMPLATES.RWA_SCOUT;
const healthy = observation();
const healthySignals = buildSignals({
  observation: healthy,
  strategy: template,
  runId: "run",
  agentId: "agent",
  idFor: (type) => type,
});
assert.equal(healthySignals.length, template.signals.length);
for (const signal of healthySignals) {
  assert.ok((SIGNAL_TYPES as readonly string[]).includes(signal.type));
  assert.equal(typeof signal.normalizedScore, "number");
  assert.equal(typeof signal.weight, "number");
  assert.equal(typeof signal.evidence, "object");
  assert.equal(signal.observedAt, healthy.observedAt);
  assert.equal(signal.source, healthy.source);
  assert.equal(signal.available, true);
  assert.notEqual(signal.value, null);
}
const healthyScore = scoreSignals(healthySignals);
assert.equal(healthyScore, 90);
assert.equal(scoreSignals(healthySignals), healthyScore);
const explained = explainOpportunity(healthyScore, healthySignals);
assert.equal(explained.headline, "Opportunity score: 90");
assert.ok(explained.reasons.includes("holder growth +18%"));
assert.ok(explained.reasons.includes("liquidity healthy"));
assert.ok(explained.reasons.includes("24h volume accelerating"));
assert.ok(explained.reasons.includes("3 observed wallets accumulating"));
assert.ok(explained.missing.includes("external sentiment unavailable"));

const missingSignals = buildSignals({
  observation: observation({ id: "obs-missing", holderGrowthPct: null, liquidityUsd: null, whaleAccumulationWallets: null }),
  strategy: template,
  runId: "run",
  agentId: "agent",
  idFor: (type) => type,
});
const missingScore = scoreSignals(missingSignals);
const missingExplanation = explainOpportunity(missingScore, missingSignals);
assert.equal(missingSignals.find((signal) => signal.type === "HOLDER_GROWTH")?.value, null);
assert.ok(missingExplanation.missing.includes("holder growth unavailable"));
assert.ok(missingExplanation.missing.includes("liquidity unavailable"));
assert.equal(missingExplanation.reasons.some((reason) => reason.startsWith("holder growth")), false);
assert.equal(JSON.stringify(missingExplanation).includes("holder growth +"), false);

const pending = await createPendingRobinhoodObservationAdapter().load(blankObservationQuery(now.toISOString(), {
  assetTypes: ["TOKEN"],
  maxAgeHours: 72,
  limit: 10,
}));
assert.deepEqual(pending.observations, []);
assert.match(pending.reason ?? "", /Agent B/);

const rwa = schedulerFor([
  healthy,
  observation({
    id: "obs-thin",
    subjectRef: "0x4444444444444444444444444444444444444444",
    symbol: "rTHIN",
    holderGrowthPct: null,
    liquidityUsd: null,
    whaleAccumulationWallets: null,
    listedOnPairFi: true,
  }),
]);
const agent = await rwa.scheduler.register({
  name: "Early RWA Hunter",
  strategyType: "RWA_SCOUT",
  instructions: rwaInstructions,
  schedule: "15m",
});
assert.equal(agent.schedule, "15m");
assert.equal(agent.compiled.assetTypes.includes("RWA"), true);
const rwaRun = await rwa.scheduler.runNow(agent.id);
assert.equal(rwaRun.status, "COMPLETED");
assert.equal(rwaRun.trigger, "MANUAL");
assert.equal(rwaRun.scannedCount, 2);
assert.ok(rwaRun.signalCount > 0);
assert.equal(rwaRun.suggestionCount, 2);
assert.equal(rwaRun.proposalCount, 1);
assert.equal(rwaRun.errorSummary, null);
const suggestions = await rwa.store.listSuggestions(agent.id);
const proposalSuggestion = suggestions.find((suggestion) => suggestion.suggestedAction === "PROPOSE_PAIR");
assert.ok(proposalSuggestion);
assert.equal(proposalSuggestion?.subjectKind, "TOKEN");
assert.equal(proposalSuggestion?.score, 90);
assert.equal(proposalSuggestion?.agentType, "PAIR_SCOUT");
assert.deepEqual(proposalSuggestion?.rationale.includes("holder growth +18%"), true);
const thin = suggestions.find((suggestion) => suggestion.subjectRef === "0x4444444444444444444444444444444444444444");
assert.equal(thin?.suggestedAction === "PROPOSE_PAIR", false);
assert.equal(JSON.stringify(thin?.rationale).includes("holder growth +"), false);
const proposals = await rwa.store.listProposals(agent.id);
assert.equal(proposals.length, 1);
assert.equal(proposals[0]?.approvalPolicy, "HUMAN_REVIEW");
assert.equal(proposals[0]?.executedTxHash, null);
assert.equal(proposals[0]?.creatorMustSign, true);
assert.equal(proposals[0]?.autoSubmit, false);
assert.equal(proposals[0]?.agentWallet, null);
const activity = (await rwa.store.listActivity(agent.id)).map((event) => event.type);
for (const type of ["AGENT_CREATED", "RUN_STARTED", "RUN_COMPLETED", "SIGNAL_FOUND", "SUGGESTION_CREATED", "PAIR_PROPOSAL_CREATED"] as const) {
  assert.ok(activity.includes(type), type);
}
assert.deepEqual(ACTIVITY_TYPES.includes("AGENT_PAUSED"), true);

const schedule = schedulerFor([]);
const scheduled = await schedule.scheduler.register({
  name: "Schedule Probe",
  strategyType: "MOMENTUM_SCOUT",
  instructions: "Track momentum on Robinhood Chain with increasing volume and healthy liquidity.",
  schedule: "15m",
});
const originalNext = scheduled.nextRunAt;
const manual = await schedule.scheduler.runNow(scheduled.id);
assert.equal(manual.status, "COMPLETED");
assert.equal(manual.trigger, "MANUAL");
assert.equal((await schedule.store.getDefinition(scheduled.id))?.nextRunAt, originalNext);
assert.equal((await schedule.store.getDefinition(scheduled.id))?.lastRunAt, now.toISOString());

await schedule.store.updateDefinition(scheduled.id, { nextRunAt: new Date(now.getTime() - 45 * 60 * 1000).toISOString() });
const missed = await schedule.scheduler.tick();
assert.equal(missed.length, 1);
assert.equal(missed[0]?.missedIntervals, 2);
assert.equal((await schedule.store.listRuns(scheduled.id)).filter((run) => run.trigger === "SCHEDULE").length, 1);
const secondTick = await schedule.scheduler.tick();
assert.equal(secondTick.length, 0);

const pausedClock = clock(now);
const paused = schedulerFor([], pausedClock);
const pausedAgent = await paused.scheduler.register({
  name: "Paused Probe",
  strategyType: "WHALE_WATCHER",
  instructions: "Watch whale wallets accumulating and distributing on Robinhood Chain.",
  schedule: "1h",
});
await paused.store.updateDefinition(pausedAgent.id, { nextRunAt: new Date(now.getTime() - 60_000).toISOString() });
await paused.scheduler.pause(pausedAgent.id);
assert.equal((await paused.scheduler.tick()).length, 0);
assert.equal((await paused.store.listActivity(pausedAgent.id)).some((event) => event.type === "AGENT_PAUSED"), true);
await paused.scheduler.resume(pausedAgent.id);
assert.equal((await paused.store.listActivity(pausedAgent.id)).some((event) => event.type === "AGENT_RESUMED"), true);
assert.equal((await paused.scheduler.tick()).length, 0);
pausedClock.advance(60 * 60_000);
const resumed = await paused.scheduler.tick();
assert.equal(resumed.length, 1);
assert.equal(resumed[0]?.status, "COMPLETED");

let releaseBatch: (batch: ObservationBatch) => void = () => undefined;
let markEntered: () => void = () => undefined;
const entered = new Promise<void>((resolve) => {
  markEntered = resolve;
});
const overlapStore = new MemoryStrategyStore();
const overlapProvider = {
  id: "slow",
  load() {
    markEntered();
    return new Promise<ObservationBatch>((resolve) => {
      releaseBatch = resolve;
    });
  },
};
const overlap = createStrategyScheduler({
  store: overlapStore,
  provider: overlapProvider,
  gateway: { async submit() { throw new Error("overlap test should not propose"); } },
  now: () => now,
});
const overlapAgent = await overlap.register({
  name: "Overlap Probe",
  strategyType: "PAIR_HUNTER",
  instructions: "Find a missing pair on Robinhood Chain with healthy liquidity and increasing volume.",
  schedule: "6h",
});
const firstRun = overlap.runNow(overlapAgent.id);
await entered;
const rejected = await overlap.runNow(overlapAgent.id).then(
  () => null,
  (err: unknown) => err,
);
assert.ok(rejected instanceof AgentBusyError);
releaseBatch({ observations: [], reason: null });
const finished = await firstRun;
assert.equal(finished.status, "COMPLETED");
assert.equal((await overlapStore.listRuns(overlapAgent.id)).length, 1);

const retryClock = clock(now);
const retryStore = new MemoryStrategyStore();
let failures = 0;
const retry = createStrategyScheduler({
  store: retryStore,
  provider: {
    id: "flaky",
    async load() {
      failures += 1;
      throw new Error("observation provider unavailable");
    },
  },
  gateway: { async submit() { throw new Error("retry test should not propose"); } },
  now: retryClock.now,
  backoffMs: () => 0,
});
const retryAgent = await retry.register({
  name: "Retry Probe",
  strategyType: "NEW_LAUNCH_HUNTER",
  instructions: example,
  schedule: "5m",
});
await retryStore.updateDefinition(retryAgent.id, { nextRunAt: new Date(now.getTime() - 1_000).toISOString() });
const failed = await retry.tick();
assert.equal((await retry.tick()).length, 0);
assert.equal((await retry.tick()).length, 0);
assert.equal(failures, 1);
assert.equal(failed[0]?.status, "FAILED");
assert.equal(failed[0]?.attempt, 1);
assert.match(failed[0]?.errorSummary ?? "", /observation provider unavailable/);
assert.equal((await retryStore.listRuns(retryAgent.id)).length, 1);
assert.equal((await retryStore.listActivity(retryAgent.id)).some((event) => event.type === "RUN_FAILED"), true);

await assert.rejects(
  () => schedule.scheduler.register({ name: "Cron", strategyType: "CUSTOM", instructions: "Watch wallets with unusual wallet activity.", schedule: "* * * * *" as SchedulePreset }),
  /5m, 15m, 1h, 6h, or 24h/,
);
assert.deepEqual(SCHEDULE_PRESETS[0], "5m");
assert.throws(() => schedule.scheduler.start(0), /at least one second/);
const loop = schedule.scheduler.start(5 * 60 * 1000);
loop.stop();

const strategyDir = join(process.cwd(), "lib/agents/strategy");
const forbiddenCall = /\b(sendTransaction|writeContract|signTypedData|signTransaction)\s*\(/;
for (const file of readdirSync(strategyDir)) {
  if (!file.endsWith(".ts")) continue;
  const source = readFileSync(join(strategyDir, file), "utf8");
  assert.equal(forbiddenCall.test(source), false, file);
  assert.equal(/from\s+["']viem["']/.test(source), false, file);
  assert.equal(source.includes("indexer/discovery"), false, file);
}
assert.equal(STRATEGY_EXECUTION.canTrade, false);
assert.equal(STRATEGY_EXECUTION.canPrepareTransaction, false);
assert.equal(STRATEGY_EXECUTION.canSign, false);
assert.equal(STRATEGY_EXECUTION.hasAgentWallet, false);
assert.equal(STRATEGY_EXECUTION.hasPrivateKey, false);
assert.equal(STRATEGY_EXECUTION.hasSessionKey, false);

await assertPairBuilderPath();

async function assertPairBuilderPath() {
  const suggestions = new Map<string, Record<string, unknown>>();
  const proposals = new Map<string, Record<string, unknown>>();
  let chainReads = 0;
  const ownerId = "usr_" + "a".repeat(64);
  const database = {
    agentDefinition: { async findUnique() { return { ownerId }; }, async findFirst() { return { ownerId }; }, async update() { return { ownerId }; } },
    agentRun: { async findUnique() { return { status: "RUNNING", attempt: 1 }; } },
    agentSuggestion: {
      async findUnique({ where }: { where: { id: string } }) {
        return suggestions.get(where.id) ?? null;
      },
      async findMany() {
        return [...suggestions.values()];
      },
      async create({ data }: { data: Record<string, unknown> }) {
        const row = { ...data, updatedAt: now };
        suggestions.set(String(data.id), row);
        return row;
      },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        const row = { ...suggestions.get(where.id), ...data };
        suggestions.set(where.id, row);
        return row;
      },
      async updateMany() {
        return { count: 0 };
      },
    },
    agentPairProposal: {
      async findUnique({ where }: { where: { id: string } }) { return proposals.get(where.id) ?? null; },
      async findUniqueOrThrow({ where }: { where: { id: string } }) { return proposals.get(where.id)!; },
      async createMany({ data }: { data: Record<string, unknown> }) {
        const row = { ...data, createdAt: now, updatedAt: now, executedTxHash: null, executedPairId: null, approvedBy: null, rejectedBy: null, rejectionReason: null, suggestion: suggestions.get(String(data.suggestionId)) ?? null };
        proposals.set(String(data.id), row);
        return { count: 1 };
      },
      async update() {
        throw new Error("Strategy test must not update a proposal into an executed transaction.");
      },
    },
  };
  setAgentsDatabaseForTests(database as unknown as AgentsDatabase);
  setNativeCatalogForTests(async () => ({ available: false, reason: "catalog unused", pairs: [], quotes: [] }));
  setAgentsChainReaderForTests(async (): Promise<ChainRead> => {
    chainReads += 1;
    return {
      snapshot: {
        chainId: 46630,
        expectedChainId: 46630,
        baseToken: token,
        quoteAsset: quote,
        caller: creator,
        pairFiNative: false,
        indexedToken: false,
        creator,
        primaryRead: "unread",
        primaryPairId: null,
        primaryStatus: null,
        primaryGraduationRequired: null,
        quoteStatus: null,
        quoteOracleHealthy: null,
        duplicatePair: null,
        callerIsCreator: null,
        callerIsAssetManager: null,
        callerIsSuperAdmin: null,
        totalSupply: null,
        minSeed: null,
        seedBps: null,
        tokenBalance: null,
        activationFee: null,
        feeBalance: null,
        secondaryGraduationTarget: null,
        simulationPrepared: null,
        simulationError: null,
        agentSignerRequested: false,
      },
      baseSymbol: "rTSLA",
      quoteSymbol: "USDG",
      assetType: "RWA",
      creator,
    };
  });
  try {
    const live = schedulerFor([healthy]);
    const liveScheduler = createStrategyScheduler({
      store: live.store,
      provider: createMockObservationProvider([healthy]),
      gateway: createPairBuilderGateway(),
      now: () => now,
    });
    const created = await liveScheduler.register({
      name: "Early RWA Hunter",
      strategyType: "RWA_SCOUT" satisfies StrategyType,
      instructions: rwaInstructions,
      schedule: "24h",
    });
    const run = await liveScheduler.runNow(created.id);
    assert.equal(run.proposalCount, 1);
    assert.equal(chainReads, 1);
    assert.equal(proposals.size, 1);
    const proposal = [...proposals.values()][0];
    assert.equal(proposal?.status, "ELIGIBILITY_CHECKED");
    assert.equal(proposal?.approvalPolicy, "HUMAN_REVIEW");
    assert.equal(proposal?.executedTxHash, null);
    assert.equal(agentsDatabase(), database);
  } finally {
    setAgentsDatabaseForTests(null);
    setAgentsChainReaderForTests(null);
    setNativeCatalogForTests(null);
  }
}

console.log("agents strategy loops: ok");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
