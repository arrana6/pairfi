/**
 * Local Terminal → Agents → Discovery handoff. Fixture data only. No database socket.
 * Does not import Discovery Prisma, agentsDatabase(), or the live observation catalog.
 *
 * Run: node --import tsx scripts/validate-local-agent-handoff.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resultHandoff } from "../lib/agents/definitions/private-results";
import { newLaunchFilterCreateHref, newLaunchFilterCreateSeed, resolveProductTemplateId } from "../lib/agents/new-launch-filter";
import { notificationTarget, poolWatcherCreateHref, poolWatcherCreateSeed } from "../lib/agents/pool-watcher";
import { createMockObservationProvider, type ChainObservation } from "../lib/agents/strategy/observations";
import { compileStrategy } from "../lib/agents/strategy/compile";
import { executeClaimedRun } from "../lib/agents/strategy/run";
import { MemoryStrategyStore } from "../lib/agents/strategy/store";
import type { AgentDefinition, AgentRun, StrategyType } from "../lib/agents/strategy/types";
import type { PairProposalGateway } from "../lib/agents/strategy/proposals";
import { parseMarketScope } from "../lib/terminal/market-scope";

const asset = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const quote = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const pool = "0x3333333333333333333333333333333333333333";
const otherPool = "0x4444444444444444444444444444444444444444";
const manager = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const venue = "uniswap-v3";
const marketKey = `4663:${venue}:${pool}`;
const href = `/discovery/markets/4663/${venue}/${pool}`;
const pairLabel = "FIXT AAA/BBB";
const now = new Date("2026-11-15T05:00:00.000Z");
const agentsFallback = "/agents/my/fixture?suggestion=unused";

function queryOf(path: string): URLSearchParams {
  return new URLSearchParams(path.slice(path.indexOf("?") + 1));
}

/** Same fields the create page reads from the query string. */
function seedFromCreateHref(path: string) {
  const params = queryOf(path);
  const requested = params.get("template") ?? undefined;
  const templateId = resolveProductTemplateId(requested);
  const key = params.get("marketKey") ?? undefined;
  const assetParam = params.get("asset") ?? undefined;
  const quoteParam = params.get("quote") ?? undefined;
  const pair = params.get("pair") ?? undefined;
  return newLaunchFilterCreateSeed({
    requested,
    templateId,
    marketKey: key,
    asset: assetParam,
    quote: quoteParam,
    pairLabel: pair,
  }) ?? poolWatcherCreateSeed({
    requested,
    templateId,
    marketKey: key,
    asset: assetParam,
    quote: quoteParam,
    pairLabel: pair,
    window: params.get("window") ?? undefined,
  });
}

function observation(poolId: string, id: string): ChainObservation {
  return {
    id,
    chainId: 4663,
    universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN",
    subjectRef: asset,
    symbol: "AAA",
    name: "Fixture Asset",
    assetType: "TOKEN",
    observedAt: now.toISOString(),
    source: "mock-robinhood-observations",
    ageHours: 12,
    liquidityUsd: 80_000,
    volumeUsd: 40_000,
    volumeGrowthPct: 80,
    holderCount: 120,
    holderGrowthPct: 40,
    transferCount: 40,
    transferVelocity: 55,
    buyCount: 30,
    sellCount: 10,
    whaleAccumulationWallets: 3,
    whaleDistributionWallets: 0,
    walletActivitySpike: false,
    listedOnPairFi: true,
    quoteAsset: quote,
    quoteSymbol: "BBB",
    creator: "0xcccccccccccccccccccccccccccccccccccccccc",
    poolAddress: poolId,
    venueId: venue,
    poolId,
    window: "24h",
    evidence: { window: "24h" },
  };
}

function strategyTypeFor(templateId: string): StrategyType {
  if (templateId === "momentum-scout") return "MOMENTUM_SCOUT";
  if (templateId === "new-launch-hunter") return "NEW_LAUNCH_HUNTER";
  throw new Error(`fixture does not run template ${templateId}`);
}

async function runScoped(instructions: string, templateId: string, name: string) {
  const strategyType = strategyTypeFor(templateId);
  const compiled = compileStrategy({ strategyType, instructions });
  if (!compiled.ok) throw new Error(compiled.reason);
  assert.equal(compiled.strategy.scope?.href, href);
  assert.equal(compiled.strategy.scope?.poolId, pool);

  const definition: AgentDefinition = {
    id: `fixture-${strategyType}`,
    name,
    strategyType,
    instructions,
    compiled: compiled.strategy,
    schedule: "15m",
    status: "ACTIVE",
    lastRunAt: null,
    nextRunAt: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  const run: AgentRun = {
    id: `run-${strategyType}`,
    agentId: definition.id,
    status: "RUNNING",
    trigger: "MANUAL",
    idempotencyKey: `idem-${strategyType}`,
    attempt: 1,
    maxAttempts: 1,
    scheduledFor: null,
    nextAttemptAt: null,
    startedAt: now.toISOString(),
    endedAt: null,
    scannedCount: 0,
    signalCount: 0,
    suggestionCount: 0,
    proposalCount: 0,
    missedIntervals: 0,
    errorSummary: null,
    suggestionIds: [],
    proposalIds: [],
    createdAt: now.toISOString(),
  };
  const store = new MemoryStrategyStore();
  await store.saveDefinition(definition);
  await store.saveRun(run);
  const gateway: PairProposalGateway = {
    async submit() {
      throw new Error("fixture must not open a pair proposal or an agents database");
    },
  };
  const finished = await executeClaimedRun({
    definition,
    run,
    provider: createMockObservationProvider([
      observation(pool, "matching-pool"),
      observation(otherPool, "other-pool"),
    ]),
    store,
    gateway,
    now,
  });
  assert.equal(finished.status, "COMPLETED", finished.errorSummary ?? "run failed");
  assert.equal(finished.proposalCount, 0);
  assert.equal(finished.scannedCount, 1, "the other pool must be dropped by scope");
  assert.equal(finished.suggestionCount, 1);
  const suggestions = await store.listSuggestions(definition.id);
  assert.equal(suggestions.length, 1);
  const suggestion = suggestions[0];
  assert.equal(suggestion.signalData.marketKey, marketKey);
  assert.equal(suggestion.pairId, null);
  const handoff = resultHandoff({
    id: suggestion.id,
    kind: "suggestion",
    baseToken: suggestion.baseToken,
    quoteAsset: suggestion.quoteAsset,
    pairId: suggestion.pairId,
    evidence: suggestion.signalData,
  });
  assert.equal(handoff.marketHref, href);
  assert.equal(notificationTarget(suggestion.signalData, agentsFallback), href);
  assert.notEqual(notificationTarget(suggestion.signalData, agentsFallback), agentsFallback);
}

async function main() {
  const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const imports = source.split("\n").filter((line) => line.trimStart().startsWith("import ")).join("\n");
  assert.doesNotMatch(imports, /agents\/db|discovery\/db|observations\/catalog|chain-provider|prisma/);

  const poolHref = poolWatcherCreateHref({ marketKey, asset, quote, pairLabel, window: "24h" });
  const poolParams = queryOf(poolHref);
  assert.equal(poolParams.get("template"), "pool-watcher");
  assert.equal(poolParams.get("marketKey"), marketKey);
  const poolSeed = seedFromCreateHref(poolHref);
  assert.ok(poolSeed);
  assert.equal(poolSeed.templateId, "momentum-scout");
  assert.equal(parseMarketScope(poolSeed.instructions)?.href, href);

  const launchHref = newLaunchFilterCreateHref({ marketKey, asset, quote, pairLabel });
  const launchParams = queryOf(launchHref);
  assert.equal(launchParams.get("template"), "new-launch-filter");
  assert.equal(launchParams.get("window"), "24h");
  assert.equal(launchParams.get("marketKey"), marketKey);
  const launchSeed = seedFromCreateHref(launchHref);
  assert.ok(launchSeed);
  assert.equal(launchSeed.templateId, "new-launch-hunter");
  assert.equal(parseMarketScope(launchSeed.instructions)?.href, href);
  assert.equal(parseMarketScope(launchSeed.instructions)?.window, "24h");

  const four = `${marketKey}:${manager}`;
  const droppedHref = poolWatcherCreateHref({ marketKey: four, asset, quote, pairLabel, window: "24h" });
  assert.equal(queryOf(droppedHref).has("marketKey"), false);
  const droppedPool = poolWatcherCreateSeed({
    requested: "pool-watcher",
    templateId: "momentum-scout",
    marketKey: four,
    asset,
    quote,
    pairLabel,
    window: "24h",
  });
  assert.ok(droppedPool);
  assert.equal(parseMarketScope(droppedPool.instructions), null);
  assert.doesNotMatch(droppedPool.instructions, new RegExp(manager));
  const droppedLaunch = newLaunchFilterCreateSeed({
    requested: "new-launch-filter",
    templateId: "new-launch-hunter",
    marketKey: four,
    asset,
    quote,
    pairLabel,
  });
  assert.ok(droppedLaunch);
  assert.equal(parseMarketScope(droppedLaunch.instructions), null);
  assert.doesNotMatch(droppedLaunch.instructions, new RegExp(manager));

  await runScoped(poolSeed.instructions, poolSeed.templateId, poolSeed.name);
  await runScoped(launchSeed.instructions, launchSeed.templateId, launchSeed.name);
  const boundary = await import("./validate-agent-observation-boundary");
  await boundary.main();

  console.log("PASS local agent handoff fixture; create scope, mock run, and /discovery/markets link; no database socket");
}

main();
