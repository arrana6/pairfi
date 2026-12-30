import assert from "node:assert/strict";
import { isSameAsset, isSelfPair } from "../lib/agents/asset-identity";
import { setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { secondaryPairPath } from "../lib/agents/live/builder/handoff";
import type { ChainRead } from "../lib/agents/live/builder/chain-reader";
import { reviewSuggestion, setAgentsChainReaderForTests, startPairBuilder } from "../lib/agents/live/service";
import { setNativeCatalogForTests } from "../lib/agents/live/native-catalog";
import { generatePairScoutSuggestions } from "../lib/agents/live/scout/generate";
import type { AgentSuggestion } from "../lib/agents/live/types";
import { assetsFromPools } from "../lib/agents/observations/normalize";
import { createObservationApi, emptyObservationCatalog } from "../lib/agents/observations/service";
import type { ObservationPoolInput } from "../lib/agents/observations/types";
import { persistSuggestionNotification, qualifyingSuggestion } from "../lib/agents/runtime/notifications";
import { createStrategyScheduler } from "../lib/agents/strategy";
import { createRobinhoodObservationProvider } from "../lib/agents/strategy/chain-provider";
import { type ChainObservation, observationQuery } from "../lib/agents/strategy/observations";
import { PrismaStrategyStore } from "../lib/agents/strategy/prisma-store";
import { createPairBuilderGateway } from "../lib/agents/strategy/proposals";
import { MemoryStrategyStore } from "../lib/agents/strategy/store";
import { rankObservation, toStrategySuggestion } from "../lib/agents/strategy/suggest";
import { NATIVE_ETH_ADDRESS as ETH } from "../lib/discovery/constants";
import { USDG_ROBINHOOD as USDG, WETH_ROBINHOOD as WETH } from "../lib/data/config";

const CHAIN = 4663, OTHER_CHAIN = 46630;
const TOKEN = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
const upper = TOKEN.replace(/[a-f]/g, char => char.toUpperCase());
const now = new Date("2026-10-12T17:00:00Z");
const ownerId = "usr_" + "a".repeat(64);
const invalidPairs = [[ETH, ETH], [TOKEN, TOKEN], [TOKEN, upper]];
const validPairs = [[ETH, WETH], [ETH, USDG], [TOKEN, WETH], [TOKEN, USDG]];

function observation(baseToken: string, quoteAsset: string): ChainObservation {
  return {
    id: `${CHAIN}:${baseToken}:${quoteAsset}`, chainId: CHAIN, universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN", subjectRef: baseToken, symbol: baseToken === ETH ? "ETH" : "TOKEN", name: "Fixture", assetType: "TOKEN",
    observedAt: now.toISOString(), source: "offline", ageHours: 1, liquidityUsd: 100_000, volumeUsd: 50_000,
    volumeGrowthPct: 100, holderCount: 100, holderGrowthPct: 50, transferCount: 100, transferVelocity: 100,
    buyCount: 100, sellCount: 0, whaleAccumulationWallets: 3, whaleDistributionWallets: 0, walletActivitySpike: true,
    listedOnPairFi: false, quoteAsset, quoteSymbol: quoteAsset === ETH ? "ETH" : "QUOTE", creator: TOKEN, poolAddress: null, evidence: {},
  };
}

function pool(baseToken: string, quoteToken: string, chainId = CHAIN): ObservationPoolInput {
  return { chainId, poolId: `${chainId}:${baseToken}:${quoteToken}`, poolAddress: null, sourceType: "ROBINHOOD_V4", venue: "uniswap-v4",
    baseToken, quoteToken, baseSymbol: baseToken === ETH ? "ETH" : "TOKEN", quoteSymbol: quoteToken === ETH ? "ETH" : "QUOTE",
    price: "1", priceUsd: "1", volumeUsd: "50000", liquidityUsd: "100000", trades: 10,
    poolCreatedAt: now.toISOString(), lastActivityAt: now.toISOString(), metadata: { buyCount: 10, sellCount: 0 } };
}

async function main() {
  for (const [baseToken, quoteAsset] of invalidPairs) assert.ok(isSelfPair({ baseToken, quoteAsset }, CHAIN));
  for (const [baseToken, quoteAsset] of validPairs) assert.equal(isSelfPair({ baseToken, quoteAsset }, CHAIN), false);
  assert.equal(isSameAsset({ chainId: CHAIN, address: TOKEN }, { chainId: OTHER_CHAIN, address: TOKEN }), false);
  assert.equal(isSameAsset({ chainId: CHAIN, address: ETH }, { chainId: OTHER_CHAIN, address: ETH }), false);
  assert.equal(isSameAsset({ chainId: CHAIN, address: "ETH" }, { chainId: CHAIN, address: "ETH" }), false);
  console.log("PASS canonical identity: ETH, ERC20, casing, chain separation, ETH/WETH distinct, valid quote pairs");

  const persisted = new Map<string, Record<string, unknown>>(), proposals = new Map<string, Record<string, unknown>>();
  const notifications = new Set<string>(), emails = new Set<string>();
  let writes = 0, reads = 0, chainReads = 0;
  const db = {
    agentDefinition: { async findUnique() { reads++; return { id: "agent", ownerId, name: "Fixture" }; }, async findFirst() { return { ownerId }; }, async update() { return {}; } },
    agentRun: { async findUnique() { return { status: "RUNNING", attempt: 1 }; } },
    agentSuggestion: {
      async createMany({ data }: { data: Record<string, unknown> }) { writes++; if (persisted.has(String(data.id))) return { count: 0 }; persisted.set(String(data.id), data); return { count: 1 }; },
      async findUnique({ where }: { where: { id: string } }) { reads++; return persisted.get(where.id) ?? null; },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) { Object.assign(persisted.get(where.id)!, data); return persisted.get(where.id); },
    },
    agentActivity: { async findUnique() { return null; } },
    agentNotification: { async createMany({ data }: { data: { id: string; suggestionId: string } }) { assert.ok(persisted.has(data.suggestionId), "No orphan notification"); notifications.add(data.id); return { count: 1 }; } },
    agentNotificationPreference: { async findUnique() { return { emailEnabled: true, verifiedEmail: "fixture@example.org" }; } },
    agentEmailDelivery: { async createMany({ data }: { data: { id: string } }) { emails.add(data.id); return { count: 1 }; } },
    agentPairProposal: {
      async findUnique({ where }: { where: { id: string } }) { return proposals.get(where.id) ?? null; },
      async createMany({ data }: { data: Record<string, unknown> }) { proposals.set(String(data.id), { ...data, createdAt: now, updatedAt: now, executedTxHash: null, executedPairId: null, approvedBy: null, rejectedBy: null, rejectionReason: null, suggestion: persisted.get(String(data.suggestionId)) ?? null }); return { count: 1 }; },
      async findUniqueOrThrow({ where }: { where: { id: string } }) { return proposals.get(where.id)!; },
    },
  } as unknown as AgentsDatabase;
  setAgentsDatabaseForTests(db);
  setNativeCatalogForTests(async () => ({ available: false, reason: "offline", pairs: [], quotes: [] }));
  setAgentsChainReaderForTests(async ({ baseToken, quoteAsset }): Promise<ChainRead> => {
    chainReads++;
    return { baseSymbol: "TOKEN", quoteSymbol: "QUOTE", assetType: "TOKEN", creator: TOKEN, snapshot: {
      chainId: OTHER_CHAIN, expectedChainId: OTHER_CHAIN, baseToken, quoteAsset, caller: TOKEN,
      pairFiNative: false, indexedToken: false, creator: TOKEN, primaryRead: "unread", primaryPairId: null, primaryStatus: null,
      primaryGraduationRequired: null, quoteStatus: null, quoteOracleHealthy: null, duplicatePair: null, callerIsCreator: null,
      callerIsAssetManager: null, callerIsSuperAdmin: null, totalSupply: null, minSeed: null, seedBps: null, tokenBalance: null,
      activationFee: null, feeBalance: null, secondaryGraduationTarget: null, simulationPrepared: null, simulationError: null, agentSignerRequested: false,
    } };
  });
  const durable = new PrismaStrategyStore();
  class TestStore extends MemoryStrategyStore {
    override async saveSuggestion(s: AgentSuggestion) { await durable.saveSuggestion(s); await super.saveSuggestion(s); }
  }
  const register = { name: "Self-pair regression", strategyType: "PAIR_HUNTER" as const, instructions: "Find missing pairs on Robinhood Chain with healthy liquidity.", schedule: "5m" as const };
  try {
    // Both scheduler triggers exercise the real persistence/notification path and
    // real Pair Builder gateway against in-memory DB and chain-read fixtures.
    for (const trigger of ["MANUAL", "SCHEDULE"] as const) {
      for (const includeValid of [false, true]) {
        persisted.clear(); proposals.clear(); notifications.clear(); emails.clear(); writes = 0; chainReads = 0;
        const store = new TestStore();
        const batch = [...invalidPairs, ...(includeValid ? validPairs : [])].map(([base, quote]) => observation(base, quote));
        const scheduler = createStrategyScheduler({ store, provider: { id: "injected", load: async () => ({ observations: batch, reason: null }) }, gateway: createPairBuilderGateway(), now: () => now });
        const agent = await scheduler.register(register);
        await store.updateDefinition(agent.id, { nextRunAt: now.toISOString() });
        const run = trigger === "MANUAL" ? await scheduler.runNow(agent.id) : (await scheduler.tick())[0];
        const count = includeValid ? validPairs.length : 0;
        assert.equal(run.trigger, trigger); assert.equal(run.status, "COMPLETED", run.errorSummary ?? "");
        assert.equal(run.suggestionCount, count); assert.equal(run.proposalCount, count);
        assert.equal(persisted.size, count); assert.equal(notifications.size, count); assert.equal(emails.size, count); assert.equal(proposals.size, count);
        assert.equal(writes, count); assert.equal(chainReads, count);
        assert.equal((await store.listSignals(run.id)).length, count * agent.compiled.signals.length, "Invalid candidates never reach scoring/signals");
        const good = toStrategySuggestion({ ranked: rankObservation({ observation: observation(TOKEN, USDG), score: 100, signals: [], strategy: agent.compiled }), strategy: agent.compiled, agentId: agent.id, runId: run.id, strategyType: "PAIR_HUNTER", now })!;
        for (const [baseToken, quoteAsset] of invalidPairs) {
          const bad = { ...good, baseToken, quoteAsset, confidence: 100 };
          const obs = observation(baseToken, quoteAsset);
          const ranked = rankObservation({ observation: obs, score: 100, signals: [], strategy: agent.compiled });
          assert.equal(ranked.action, null);
          assert.equal(toStrategySuggestion({ ranked: { ...ranked, action: "PROPOSE_PAIR" }, strategy: agent.compiled, agentId: agent.id, runId: run.id, strategyType: "PAIR_HUNTER", now }), null);
          const before = [reads, writes, chainReads, persisted.size, notifications.size, emails.size, proposals.size];
          await assert.rejects(durable.saveSuggestion(bad), /two different assets/);
          await assert.rejects(new MemoryStrategyStore().saveSuggestion(bad), /two different assets/);
          assert.equal(qualifyingSuggestion(bad), false);
          await persistSuggestionNotification(db, bad);
          await assert.rejects(createPairBuilderGateway().submit({ suggestion: bad, agentId: agent.id, runId: run.id, now }), /two different assets/);
          await assert.rejects(startPairBuilder({ baseToken, quoteAsset, caller: TOKEN, now }), /two different assets/);
          assert.equal(secondaryPairPath({ baseToken, quoteAsset }), null);
          assert.deepEqual([reads, writes, chainReads, persisted.size, notifications.size, emails.size, proposals.size], before);
        }
        for (const [baseToken, quoteAsset] of validPairs) assert.ok(secondaryPairPath({ baseToken, quoteAsset }));
        // A duplicate incoming draft cannot notify for a different stored row.
        const duplicate = { ...good, id: "duplicate", confidence: 100 };
        persisted.set(duplicate.id, { ...duplicate, status: "REJECTED" });
        const previousNotifications = notifications.size;
        await durable.saveSuggestion(duplicate);
        assert.equal(notifications.size, previousNotifications);
        // Existing invalid rows from an older RC cannot enter Builder on review.
        persisted.set("legacy", { ...good, id: "legacy", definitionId: null, baseToken: ETH, quoteAsset: ETH, createdAt: now, expiresAt: new Date(now.getTime() + 60_000) });
        const beforeChain = chainReads, beforeProposals = proposals.size;
        await assert.rejects(reviewSuggestion("legacy", TOKEN, now), /two different assets/);
        assert.equal(chainReads, beforeChain); assert.equal(proposals.size, beforeProposals);
        console.log(`PASS ${trigger} ${includeValid ? "mixed valid/invalid" : "invalid-only"}: no invalid suggestion, notification, email, proposal or handoff`);
      }
    }

    const scheduler = createStrategyScheduler({ store: new MemoryStrategyStore(), provider: { id: "empty", load: async () => ({ observations: [], reason: null }) }, now: () => now });
    const agent = await scheduler.register(register);
    const loadPools = async (pools: ObservationPoolInput[]) => {
      const catalog = { ...emptyObservationCatalog(now, CHAIN, OTHER_CHAIN), pools, assets: assetsFromPools(pools) };
      return createRobinhoodObservationProvider(createObservationApi(async () => catalog, () => now)).load(observationQuery(agent.compiled, now));
    };
    const fallback = await loadPools([pool(TOKEN, ETH)]);
    const eth = fallback.observations.find(row => row.subjectRef === ETH)!;
    assert.ok(eth); assert.equal(eth.quoteAsset, TOKEN); assert.equal(eth.quoteSymbol, "TOKEN");
    assert.equal(fallback.observations.find(row => row.subjectRef === TOKEN)?.quoteAsset, ETH);
    const bothSides = await loadPools([pool(TOKEN, ETH), pool(ETH, USDG), pool(ETH, WETH, OTHER_CHAIN)]);
    assert.equal(bothSides.observations.find(row => row.chainId === CHAIN && row.subjectRef === ETH)?.quoteAsset, USDG);
    assert.equal(bothSides.observations.find(row => row.chainId === OTHER_CHAIN && row.subjectRef === ETH)?.quoteAsset?.toLowerCase(), WETH.toLowerCase());
    const invalidOnly = await loadPools([pool(ETH, ETH), pool(TOKEN, TOKEN)]);
    assert.equal(invalidOnly.observations.length, 0);
    for (const row of [...fallback.observations, ...bothSides.observations]) assert.equal(isSelfPair({ baseToken: row.subjectRef, quoteAsset: row.quoteAsset }, row.chainId), false);
    console.log("PASS ObservationProvider quote-side ETH reproduction, base-side preference, chain isolation and malformed pool filtering");

    const scout = generatePairScoutSuggestions({ now, pairs: [{ pairId: "fixture", baseToken: TOKEN, baseSymbol: "T", quoteAsset: USDG, quoteSymbol: "USDG", status: "GRADUATED", isPrimary: true, volume24hUsd: "100", tradeCount: 10, buyCount: 10, sellCount: 0, priceUsd: "1", launchPriceUsd: "1", lastTradeAt: now.toISOString(), creator: TOKEN }], quotes: [upper, WETH].map(address => ({ address, symbol: "Q", status: "ACTIVE", oracleStatus: "HEALTHY", type: "TOKEN" })), trends: { available: false, provider: "fixture", reason: "offline" } });
    assert.equal(scout.suggestions.length, 1); assert.equal(scout.suggestions[0].quoteAsset, WETH.toLowerCase());
    console.log("PASS Pair Scout quote enumeration retains distinct-token guard");
  } finally {
    setAgentsDatabaseForTests(null); setAgentsChainReaderForTests(null); setNativeCatalogForTests(null);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
