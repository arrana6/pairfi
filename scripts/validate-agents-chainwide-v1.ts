/**
 * Early RWA Hunter chainwide integration.
 * In-memory definitions, observations, and pair proposals. No database migration and no chain write.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { agentsDatabase, setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { createAgent } from "../lib/agents/definitions/service";
import { createMemoryAgentDefinitionStore } from "../lib/agents/definitions/store";
import { getTemplate } from "../lib/agents/definitions/templates";
import { createAgentOwnerId } from "../lib/agents/definitions/owner-id";
import type { ChainRead } from "../lib/agents/live/builder/chain-reader";
import { setAgentsChainReaderForTests } from "../lib/agents/live/service";
import { setNativeCatalogForTests } from "../lib/agents/live/native-catalog";
import { createObservationApi, emptyObservationCatalog } from "../lib/agents/observations/service";
import { OBSERVATION_SOURCE, type ObservationCatalog, type ObservationPoolInput } from "../lib/agents/observations/types";
import { createRobinhoodObservationProvider } from "../lib/agents/strategy/chain-provider";
import { blankObservationQuery } from "../lib/agents/strategy/observations";
import { strategyDefinitionFromRecord } from "../lib/agents/strategy/from-definition";
import { createStrategyScheduler } from "../lib/agents/strategy/index";
import { createPairBuilderGateway } from "../lib/agents/strategy/proposals";
import { MemoryStrategyStore } from "../lib/agents/strategy/store";
import { STRATEGY_EXECUTION } from "../lib/agents/strategy/types";

const root = path.resolve(import.meta.dirname, "..");
const now = new Date("2026-10-07T12:00:00.000Z");
const CHAIN = 4663;
const NATIVE = 46630;
const TOKEN = "0x1111111111111111111111111111111111111111";
const DYOR = "0x4444444444444444444444444444444444444444";
const QUOTE = "0x2222222222222222222222222222222222222222";
const CREATOR = "0x3333333333333333333333333333333333333333";
const INSTRUCTIONS =
  "Continuously scan Robinhood Chain for RWA/tokenized-stock assets showing increasing volume, holder growth, healthy liquidity and unusual wallet accumulation.";

function hoursAgo(hours: number): string {
  return new Date(now.getTime() - hours * 3_600_000).toISOString();
}

function pool(input: ObservationPoolInput): ObservationPoolInput {
  return input;
}

function catalog(): ObservationCatalog {
  const base = emptyObservationCatalog(now, CHAIN, NATIVE);
  return {
    ...base,
    observedAt: now.toISOString(),
    availability: { discovery: "available", native: "available", transfers: "available", snapshots: "available" },
    assets: [
      {
        chainId: CHAIN,
        token: TOKEN,
        sourceType: OBSERVATION_SOURCE.ROBINHOOD_V4,
        symbol: "rTSLA",
        name: "Tokenized Tesla",
        symbolReliable: true,
        firstSeenAt: hoursAgo(20),
        category: "RWA",
      },
      {
        chainId: CHAIN,
        token: DYOR,
        sourceType: OBSERVATION_SOURCE.ROBINHOOD_V2,
        symbol: "rAAPL",
        name: "Tokenized Apple",
        symbolReliable: true,
        firstSeenAt: hoursAgo(20),
        category: "RWA",
      },
    ],
    pools: [
      pool({
        chainId: CHAIN,
        poolId: "pool-rtsla",
        poolAddress: null,
        sourceType: OBSERVATION_SOURCE.ROBINHOOD_V4,
        venue: "uniswap-v4",
        baseToken: TOKEN,
        quoteToken: QUOTE,
        baseSymbol: "rTSLA",
        quoteSymbol: "USDG",
        price: "1.25",
        priceUsd: "1.25",
        volumeUsd: "40000",
        liquidityUsd: "80000",
        trades: 12,
        poolCreatedAt: hoursAgo(20),
        lastActivityAt: hoursAgo(1),
        metadata: { creator: CREATOR, status: "ACTIVE" },
      }),
      pool({
        chainId: CHAIN,
        poolId: "pool-raapl",
        poolAddress: "0x5555555555555555555555555555555555555555",
        sourceType: OBSERVATION_SOURCE.ROBINHOOD_V2,
        venue: "uniswap-v2",
        baseToken: DYOR,
        quoteToken: QUOTE,
        baseSymbol: "rAAPL",
        quoteSymbol: "USDG",
        price: "2",
        priceUsd: "2",
        volumeUsd: "30000",
        liquidityUsd: "90000",
        trades: 8,
        poolCreatedAt: hoursAgo(20),
        lastActivityAt: hoursAgo(1),
        metadata: { creator: CREATOR },
      }),
      pool({
        chainId: NATIVE,
        poolId: "0x" + "66".repeat(32),
        poolAddress: null,
        sourceType: OBSERVATION_SOURCE.PAIRFI_NATIVE,
        venue: "pairfi-native",
        baseToken: DYOR,
        quoteToken: QUOTE,
        baseSymbol: "rAAPL",
        quoteSymbol: "USDG",
        price: "2",
        priceUsd: "2",
        volumeUsd: "9000",
        liquidityUsd: null,
        trades: 3,
        poolCreatedAt: hoursAgo(30),
        lastActivityAt: hoursAgo(2),
        metadata: { status: "GRADUATED", creator: CREATOR },
      }),
    ],
    transfers: [
      {
        chainId: CHAIN,
        tokenAddress: TOKEN,
        from: "0x0000000000000000000000000000000000000000",
        to: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        amount: "10",
        txHash: "0x" + "11".repeat(32),
        logIndex: 0,
        blockNumber: "10",
        timestamp: hoursAgo(1),
      },
    ],
    walletObservations: ["0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "0xcccccccccccccccccccccccccccccccccccccccc"].map(
      (wallet, index) => ({
        chainId: CHAIN,
        tokenAddress: TOKEN,
        wallet,
        classification: "ACCUMULATING" as const,
        window: "agents:24h" as const,
        observedAt: now.toISOString(),
        netFlow: "3",
        txHash: `0x${(index + 1).toString(16).padStart(64, "0")}`,
        blockNumber: "11",
        logIndex: index,
      }),
    ).concat([
      {
        chainId: CHAIN,
        tokenAddress: DYOR,
        wallet: "0xdddddddddddddddddddddddddddddddddddddddd",
        classification: "ACCUMULATING",
        window: "agents:24h",
        observedAt: now.toISOString(),
        netFlow: "2",
        txHash: "0x" + "22".repeat(32),
        blockNumber: "12",
        logIndex: 0,
      },
    ]),
    holderSnapshots: [
      { chainId: CHAIN, tokenAddress: TOKEN, capturedAt: hoursAgo(24), holderCount: 100, top10Concentration: null, top20Concentration: null, completeness: "partial" },
      { chainId: CHAIN, tokenAddress: TOKEN, capturedAt: now.toISOString(), holderCount: 118, top10Concentration: null, top20Concentration: null, completeness: "partial" },
      { chainId: CHAIN, tokenAddress: DYOR, capturedAt: hoursAgo(24), holderCount: 50, top10Concentration: null, top20Concentration: null, completeness: "partial" },
      { chainId: CHAIN, tokenAddress: DYOR, capturedAt: now.toISOString(), holderCount: 60, top10Concentration: null, top20Concentration: null, completeness: "partial" },
    ],
  };
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

async function main() {
  const suggestions = new Map<string, Record<string, unknown>>();
  const proposals = new Map<string, Record<string, unknown>>();
  let chainReads = 0;
  let chainWrites = 0;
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
        if ("executedTxHash" in data && data.executedTxHash) chainWrites += 1;
        const row = {
          ...data,
          createdAt: now,
          updatedAt: now,
          executedTxHash: null,
          executedPairId: null,
          approvedBy: null,
          rejectedBy: null,
          rejectionReason: null,
          suggestion: suggestions.get(String(data.suggestionId)) ?? null,
        };
        proposals.set(String(data.id), row);
        return { count: 1 };
      },
      async update() {
        chainWrites += 1;
        throw new Error("Chainwide integration must not update a proposal into an executed transaction.");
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
        baseToken: TOKEN,
        quoteAsset: QUOTE,
        caller: CREATOR,
        pairFiNative: false,
        indexedToken: false,
        creator: CREATOR,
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
      creator: CREATOR,
    };
  });

  try {
    const ownerId = createAgentOwnerId();
    const template = getTemplate("rwa-scout");
    const created = await createAgent(
      createMemoryAgentDefinitionStore(),
      {
        ownerId,
        templateId: "rwa-scout",
        name: "Early RWA Hunter",
        instructions: INSTRUCTIONS,
        strategyConfig: template.strategyConfig,
        schedulePreset: "every-15-minutes",
        enabled: true,
        ownerWallet: null,
      },
      { now, id: "early-rwa-hunter" },
    );
    assert.equal(created.name, "Early RWA Hunter");
    assert.equal(created.template, "rwa-scout");
    assert.equal(created.schedulePreset, "every-15-minutes");
    const definition = strategyDefinitionFromRecord(created);
    assert.equal(definition.strategyType, "RWA_SCOUT");
    assert.equal(definition.schedule, "15m");
    assert.equal(definition.status, "ACTIVE");
    assert.equal(definition.compiled.universe, "ROBINHOOD_CHAIN");
    assert.ok(definition.compiled.signals.includes("HOLDER_GROWTH"));
    assert.ok(definition.compiled.signals.includes("WHALE_ACCUMULATION"));

    const api = createObservationApi(async () => catalog(), () => now);
    const provider = createRobinhoodObservationProvider(api);
    const batch = await provider.load(blankObservationQuery(now.toISOString(), {
      assetTypes: definition.compiled.assetTypes,
      maxAgeHours: definition.compiled.maxAgeHours,
    }));
    const observed = batch.observations.find((item) => item.symbol === "rTSLA");
    assert.ok(observed);
    assert.equal(observed?.volumeGrowthPct, null);
    assert.equal(observed?.liquidityUsd, 80000);
    assert.equal(observed?.holderGrowthPct, 18);
    assert.equal(observed?.whaleAccumulationWallets, 3);
    assert.equal(observed?.listedOnPairFi, false);
    assert.equal(observed?.evidence.walletCoverage, "partial");
    assert.equal(observed?.evidence.transferCoverage, "partial");
    assert.notEqual(observed?.source, "mock-robinhood-observations");

    const store = new MemoryStrategyStore();
    await store.saveDefinition(definition);
    const scheduler = createStrategyScheduler({
      store,
      provider,
      gateway: createPairBuilderGateway(),
      now: () => now,
    });
    const run = await scheduler.runNow(definition.id);
    assert.equal(run.status, "COMPLETED");
    assert.equal(run.trigger, "MANUAL");
    assert.equal(run.scannedCount, 2);
    assert.ok(run.signalCount > 0);
    assert.equal(run.suggestionCount, 2);
    assert.equal(run.proposalCount, 1);
    assert.equal(run.errorSummary, null);

    const signals = await store.listSignals(run.id);
    const volume = signals.find((signal) => signal.subjectRef === TOKEN && signal.type === "VOLUME_GROWTH");
    const holders = signals.find((signal) => signal.subjectRef === TOKEN && signal.type === "HOLDER_GROWTH");
    const whales = signals.find((signal) => signal.subjectRef === TOKEN && signal.type === "WHALE_ACCUMULATION");
    assert.equal(volume?.available, false);
    assert.equal(volume?.value, null);
    assert.equal(holders?.available, true);
    assert.equal(holders?.evidence.coverage, "partial");
    assert.equal(whales?.evidence.coverage, "partial");
    assert.ok(signals.every((signal) => signal.source !== "mock-robinhood-observations"));

    const saved = await store.listSuggestions(definition.id);
    const proposalSuggestion = saved.find((suggestion) => suggestion.suggestedAction === "PROPOSE_PAIR");
    const dyor = saved.find((suggestion) => suggestion.agentType === "DYOR");
    assert.ok(proposalSuggestion);
    assert.equal(proposalSuggestion?.score == null, false);
    assert.ok(proposalSuggestion?.rationale.includes("Observed holder growth of +18% in the indexed window."));
    assert.ok(proposalSuggestion?.rationale.includes("Observed net wallet accumulation in the indexed window."));
    assert.equal(JSON.stringify(proposalSuggestion).includes("definitely"), false);
    assert.equal(JSON.stringify(proposalSuggestion).toLowerCase().includes("whales are"), false);
    const reasoning = proposalSuggestion?.signalData.reasoning as { missing?: string[] } | undefined;
    assert.ok(reasoning?.missing?.includes("volume growth unavailable"));
    assert.ok(dyor);
    assert.equal(dyor?.suggestedAction === "PROPOSE_PAIR", false);

    const pairProposals = await store.listProposals(definition.id);
    assert.equal(pairProposals.length, 1);
    assert.equal(pairProposals[0]?.creatorMustSign, true);
    assert.equal(pairProposals[0]?.autoSubmit, false);
    assert.equal(pairProposals[0]?.agentWallet, null);
    assert.equal(pairProposals[0]?.executedTxHash, null);
    assert.equal(proposals.size, 1);
    assert.equal([...proposals.values()][0]?.executedTxHash, null);
    assert.equal([...proposals.values()][0]?.approvalPolicy, "HUMAN_REVIEW");
    assert.equal(chainReads, 1);
    assert.equal(chainWrites, 0);
    assert.equal(STRATEGY_EXECUTION.canTrade, false);
    assert.equal(STRATEGY_EXECUTION.canPrepareTransaction, false);
    assert.equal(STRATEGY_EXECUTION.canSign, false);
    assert.equal(STRATEGY_EXECUTION.hasAgentWallet, false);
    assert.equal(agentsDatabase(), database);

    const activity = (await store.listActivity(definition.id)).map((event) => event.type);
    for (const type of ["RUN_STARTED", "SIGNAL_FOUND", "SUGGESTION_CREATED", "PAIR_PROPOSAL_CREATED", "RUN_COMPLETED"] as const) {
      assert.ok(activity.includes(type), type);
    }

    for (const file of walk(path.join(root, "lib/agents/observations"))) {
      if (!file.endsWith(".ts")) continue;
      const source = readFileSync(file, "utf8");
      assert.equal(source.includes("lib/agents/definitions"), false, file);
      assert.equal(source.includes("lib/agents/strategy"), false, file);
    }
    for (const file of walk(path.join(root, "lib/agents/strategy"))) {
      if (!file.endsWith(".ts")) continue;
      const source = readFileSync(file, "utf8");
      assert.equal(source.includes("lib/discovery"), false, file);
      assert.equal(source.includes("discoveredMarket"), false, file);
      assert.equal(/\bsendTransaction\s*\(/.test(source), false, file);
    }

    const schema = readFileSync(path.join(root, "prisma/schema.prisma"), "utf8");
    for (const model of ["AgentDefinition", "AgentRun", "AgentActivity", "AgentSignal", "AgentSuggestion", "AgentPairProposal", "AssetObservation", "PoolObservation"]) {
      assert.equal(schema.match(new RegExp(`^model ${model} \\{`, "gm"))?.length ?? 0, 1, model);
    }
    const migrations = readdirSync(path.join(root, "prisma/migrations"))
      .filter((name) => name !== "migration_lock.toml")
      .sort();
    for (const name of [
      "20261005103000_agent_definitions",
      "20261005153000_agent_chain_observations",
      "20261005160000_agent_strategy_loops",
      "20261010120000_agents_runtime_wallet_safety",
      "20261010121000_transfer_cursor_safety",
      "20261010123000_agent_run_overlap_guard",
    ]) {
      assert.ok(migrations.includes(name), name);
    }
    const strategySql = readFileSync(path.join(root, "prisma/migrations/20261005160000_agent_strategy_loops/migration.sql"), "utf8");
    const strategyExecutable = strategySql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    assert.match(strategyExecutable, /ALTER TABLE "AgentRun"/);
    assert.doesNotMatch(strategyExecutable, /CREATE TABLE "AgentDefinition"/);
    assert.doesNotMatch(strategyExecutable, /DROP TABLE/i);
    const observationSql = readFileSync(path.join(root, "prisma/migrations/20261005153000_agent_chain_observations/migration.sql"), "utf8");
    assert.match(observationSql, /CREATE TABLE "AssetObservation"/);
    assert.match(observationSql, /CREATE TABLE "PoolObservation"/);
  } finally {
    setAgentsDatabaseForTests(null);
    setAgentsChainReaderForTests(null);
    setNativeCatalogForTests(null);
  }

  console.log("chainwide agents v1: ok");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
