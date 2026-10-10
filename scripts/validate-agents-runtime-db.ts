import assert from "node:assert/strict";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { agentsDatabase } from "../lib/agents/db";
import { authenticatedOwnerId } from "../lib/auth/privy-session";
import { createAgent, pauseAgent, resumeAgent } from "../lib/agents/definitions/service";
import { getTemplate } from "../lib/agents/definitions/templates";
import { createPrismaAgentDefinitionStore } from "../lib/agents/definitions/prisma-store";
import { PrismaStrategyStore } from "../lib/agents/strategy/prisma-store";
import { createStrategyScheduler } from "../lib/agents/strategy";
import { createPrismaTransferScanStore } from "../lib/agents/observations/prisma-scan-store";
import { runTransferScan, type TransferReadClient } from "../lib/agents/observations/transfer-scan";
import { persistTransferBatch } from "../lib/intel/transfers/persist";
import { setVerifiedAgentEmail, listNotifications, readNotification, deliverAgentEmails } from "../lib/agents/runtime/notifications";
import { handleAgentApplication } from "./agents/application";
import { agentRequestIdentity } from "../lib/agents/live/identity-context";
import { setNativeCatalogForTests } from "../lib/agents/live/native-catalog";
import { createPairBuilderGateway } from "../lib/agents/strategy/proposals";
import { getSuggestion, getPairBuilder, listSuggestions, setAgentsChainReaderForTests } from "../lib/agents/live/service";
import { encodeEventTopics, encodeAbiParameters } from "viem";
import { ERC20_TRANSFER_EVENT } from "../lib/intel/transfers/logs";
import type { AgentRun } from "../lib/agents/strategy/types";
import type { AgentSuggestion } from "../lib/agents/live/types";

async function main() {
  const url = process.env.AGENTS_DATABASE_URL;
  if (!url || process.env.DATABASE_URL !== url || new URL(url).hostname !== "127.0.0.1" || new URL(url).port !== "55439" || new URL(url).pathname !== "/pairfi_agents_runtime_test") throw new Error("Only the disposable local runtime-test database is permitted.");
  process.env.TRANSFER_DATABASE_URL = url;
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  await db.$executeRawUnsafe('TRUNCATE "AgentDefinition", "AgentSuggestion", "AgentPairProposal", "AgentOwnerRuntime", "AgentNotification", "AgentNotificationPreference", "AgentEmailDelivery", "TokenTransfer", "TokenTransferCursor", "WalletTokenBalance", "WalletObservation", "HolderSnapshot" CASCADE');
  const app = agentsDatabase();
  const suffix = crypto.randomUUID();
  const ownerA = authenticatedOwnerId(`did:privy:a-${suffix}`), ownerB = authenticatedOwnerId(`did:privy:b-${suffix}`);
  const definitions = createPrismaAgentDefinitionStore();
  const template = getTemplate("whale-watcher");
  const draft = { templateId: template.id, instructions: template.instructions, strategyConfig: template.strategyConfig, schedulePreset: "every-5-minutes" as const, enabled: true };
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => createAgent(definitions, { ...draft, name: `Quota ${i}`, ownerId: ownerA })));
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 5);
  const agents = await definitions.listDefinitions(ownerA);
  for (const row of agents) await pauseAgent(definitions, ownerA, row.id);
  const agent = agents[0];
  await resumeAgent(definitions, ownerA, agent.id);
  assert.equal(await definitions.getDefinition(ownerB, agent.id), null);
  for (const path of [`/api/agents/definitions/${agent.id}`, `/api/agents/definitions/${agent.id}/run`, `/api/agents/definitions/${agent.id}/pause`, `/api/agents/definitions/${agent.id}/resume`]) {
    const result = await handleAgentApplication(path.endsWith(agent.id) ? "GET" : "POST", new URL(path, "http://local"), Buffer.from("{}"), ownerB);
    assert.ok(result && [400, 404].includes(result.status));
  }
  assert.equal((await handleAgentApplication("POST", new URL("http://local/api/agents/definitions"), Buffer.from(JSON.stringify(draft)), "own_12345678-1234-1234-1234-123456789abc"))?.status, 401);
  console.log("PASS concurrent 5-agent quota, authenticated-only legacy boundary and cross-user definition/actions");

  const store = new PrismaStrategyStore();
  let now = new Date();
  const scheduler = () => createStrategyScheduler({ store: new PrismaStrategyStore(), now: () => now, provider: { id: "db-test", load: async () => ({ observations: [], reason: null }) } });
  await app.agentDefinition.update({ where: { id: agent.id }, data: { nextRunAt: now } });
  const ticks = await Promise.all([scheduler().tick(), scheduler().tick()]);
  assert.equal(ticks.flat().length, 1);
  assert.equal(await app.agentRun.count({ where: { agentId: agent.id } }), 1);
  now = new Date(now.getTime() + 300_000);
  await Promise.all([scheduler().tick(), scheduler().tick()]);
  assert.equal(await app.agentRun.count({ where: { agentId: agent.id } }), 2);
  const manual = await Promise.allSettled([scheduler().runNow(agent.id), scheduler().runNow(agent.id)]);
  assert.equal(manual.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(manual.filter((r) => r.status === "rejected").length, 1);
  const other = await createAgent(definitions, { ...draft, name: "Rate across agents", ownerId: ownerA });
  await assert.rejects(() => scheduler().runNow(other.id), /once per minute/);
  await pauseAgent(definitions, ownerA, other.id);
  console.log("PASS concurrent scheduler ticks, 5m recurrence, restart through a new scheduler instance, per-user manual rate limit");

  now = new Date(now.getTime() + 300_000);
  let release!: () => void;
  let entered!: () => void;
  const observed = new Promise<void>((resolve) => { entered = resolve; });
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const slow = createStrategyScheduler({ store, now: () => now, provider: { id: "slow", load: async () => { entered(); await wait; return { observations: [], reason: null }; } } });
  const running = slow.runNow(agent.id);
  await observed;
  await pauseAgent(definitions, ownerA, agent.id);
  release();
  await running;
  const paused = await app.agentDefinition.findUniqueOrThrow({ where: { id: agent.id } });
  assert.equal(paused.enabled, false); assert.equal(paused.nextRunAt, null);
  await assert.rejects(() => scheduler().runNow(agent.id), /Paused/);
  await resumeAgent(definitions, ownerA, agent.id);
  now = new Date(now.getTime() + 300_000);
  await app.agentDefinition.update({ where: { id: agent.id }, data: { nextRunAt: now } });
  const broken = createStrategyScheduler({ store, now: () => now, provider: { id: "broken", load: async () => { throw new Error("Injected provider failure"); } } });
  assert.equal((await broken.tick())[0]?.status, "FAILED");
  assert.equal((await broken.tick()).length, 0);
  const original = (await store.listRuns(agent.id))[0];
  const stale: AgentRun = { ...original, id: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), status: "QUEUED", trigger: "SCHEDULE", scheduledFor: null, attempt: 0, createdAt: new Date(now.getTime() - 3600_000).toISOString() };
  const claimed = await store.tryStartRun(stale, new Date(now.getTime() - 3600_000));
  assert.ok(claimed);
  await scheduler().tick();
  assert.equal((await app.agentRun.findUniqueOrThrow({ where: { id: stale.id } })).status, "FAILED");
  await assert.rejects(() => store.finishRun({ ...claimed, status: "COMPLETED" }, now, now.toISOString()), /lease lost/);
  console.log("PASS pause during run, failure schedule advancement, stale-run recovery and late completion fencing");

  const suggestion: AgentSuggestion = { id: crypto.randomUUID(), agentType: "DYOR", baseToken: "0x" + "1".repeat(40), baseSymbol: "TEST", quoteAsset: "0x" + "2".repeat(40), quoteSymbol: "USD", category: "other", score: 85, confidence: 80, confidenceLabel: "high", rationale: ["Two observed addresses accumulated tokens."], signalData: {}, status: "SUGGESTED", eligibility: "Not eligible yet", eligibilityReason: null, creator: "0x" + "3".repeat(40), pairId: null, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 86400_000).toISOString(), subjectKind: "TOKEN", subjectRef: "0x" + "1".repeat(40), suggestedAction: "OPPORTUNITY", definitionId: agent.id, runId: original.id };
  await setVerifiedAgentEmail(ownerA, "runtime@example.invalid", true);
  await Promise.all([store.saveSuggestion(suggestion), store.saveSuggestion(suggestion)]);
  assert.equal(await app.agentNotification.count({ where: { suggestionId: suggestion.id } }), 1);
  assert.equal(await app.agentEmailDelivery.count({ where: { notificationId: `suggestion:${suggestion.id}` } }), 1);
  await store.saveSuggestion({ ...suggestion, expiresAt: new Date(now.getTime() + 999999999).toISOString() });
  assert.equal((await app.agentSuggestion.findUniqueOrThrow({ where: { id: suggestion.id } })).expiresAt.toISOString(), suggestion.expiresAt);
  const notification = (await listNotifications(ownerA))[0];
  assert.equal((await listNotifications(ownerB)).length, 0);
  assert.equal(await readNotification(ownerB, notification.id, true), false);
  assert.equal(await readNotification(ownerA, notification.id, true), true);
  assert.equal(await agentRequestIdentity.run(ownerB, () => getSuggestion(suggestion.id, now)), null);
  assert.ok(await agentRequestIdentity.run(ownerA, () => getSuggestion(suggestion.id, now)));
  assert.equal(await getSuggestion(suggestion.id, now), null);
  const signal = { id: `signal:${suggestion.id}`, runId: original.id, agentId: agent.id, type: "WHALE_ACCUMULATION" as const, value: 2, normalizedScore: 80, weight: 20, available: true, evidence: {}, observedAt: now.toISOString(), source: "TRANSFER", subjectRef: suggestion.baseToken };
  await Promise.all([store.saveSignals([signal]), store.saveSignals([signal])]);
  assert.equal(await app.agentSignal.count({ where: { id: signal.id } }), 1);
  setNativeCatalogForTests(async () => ({ available: true, reason: null, pairs: [], quotes: [] }));
  const feed = await listSuggestions({ now });
  assert.equal(feed.suggestions.some((s) => s.id === suggestion.id), false);
  assert.equal((await app.agentSuggestion.findUniqueOrThrow({ where: { id: suggestion.id } })).status, "SUGGESTED");
  setNativeCatalogForTests(null);
  setAgentsChainReaderForTests(async () => ({ baseSymbol: "TEST", quoteSymbol: "USD", assetType: "CRYPTO", creator: suggestion.creator, snapshot: {
    chainId: 46630, expectedChainId: 46630, baseToken: suggestion.baseToken, quoteAsset: suggestion.quoteAsset, caller: suggestion.creator,
    pairFiNative: false, indexedToken: false, creator: suggestion.creator, primaryRead: "unread", primaryPairId: null, primaryStatus: null, primaryGraduationRequired: null,
    quoteStatus: null, quoteOracleHealthy: null, duplicatePair: null, callerIsCreator: null, callerIsAssetManager: null, callerIsSuperAdmin: null,
    totalSupply: null, minSeed: null, seedBps: null, tokenBalance: null, activationFee: null, feeBalance: null, secondaryGraduationTarget: null,
    simulationPrepared: null, simulationError: null, agentSignerRequested: false,
  } }));
  const gateway = createPairBuilderGateway();
  const proposalInput = { suggestion: { ...suggestion, suggestedAction: "PROPOSE_PAIR" as const }, agentId: agent.id, runId: original.id, now };
  const proposals = await Promise.all([gateway.submit(proposalInput), gateway.submit(proposalInput)]);
  assert.equal(proposals[0].id, proposals[1].id);
  assert.equal(await app.agentPairProposal.count({ where: { suggestionId: suggestion.id } }), 1);
  await app.agentPairProposal.update({ where: { id: proposals[0].id }, data: { status: "REJECTED", rejectionReason: "human review" } });
  await gateway.submit(proposalInput);
  assert.equal((await app.agentPairProposal.findUniqueOrThrow({ where: { id: proposals[0].id } })).status, "REJECTED");
  assert.equal(await agentRequestIdentity.run(ownerB, () => getPairBuilder(proposals[0].id, null, now)), null);
  setAgentsChainReaderForTests(null);
  assert.equal(await deliverAgentEmails(undefined, now), 0);
  await deliverAgentEmails({ send: async () => { throw new Error("Injected email failure"); } }, now);
  const outbox = await app.agentEmailDelivery.findUniqueOrThrow({ where: { id: notification.id } });
  assert.equal(outbox.status, "PENDING"); assert.equal(outbox.attempts, 1);
  let sends = 0;
  const mailer = { send: async ({ idempotencyKey }: { idempotencyKey: string }) => { assert.equal(idempotencyKey, notification.id); sends++; } };
  await Promise.all([deliverAgentEmails(mailer, outbox.nextAttemptAt), deliverAgentEmails(mailer, outbox.nextAttemptAt)]);
  assert.equal(sends, 1);
  console.log("PASS in-app notifications, email outbox retry/claim, no provider behavior, qualification, ownership and suggestion expiry isolation");

  const token = `0x${suffix.replaceAll("-", "").padEnd(40, "0")}`;
  const wallet = "0x" + "5".repeat(40), zero = "0x" + "0".repeat(40);
  const fact = { chainId: 4663, tokenAddress: token, from: zero, to: wallet, amount: "100", txHash: `0x${suffix.replaceAll("-", "").padEnd(64, "1")}`, logIndex: 0, blockNumber: "10", timestamp: new Date().toISOString() };
  const batch = { chainId: 4663, tokenAddress: token, startBlock: 10n, fromBlock: 10n, indexedToBlock: 10n, indexedBlockHash: "0x" + "a".repeat(64), historyComplete: true, completeness: "complete" as const, coveredFrom: new Date(fact.timestamp), coveredTo: new Date(fact.timestamp), transfers: [fact], decimals: 0, now: new Date() };
  const writes = await Promise.all([persistTransferBatch(batch), persistTransferBatch(batch)]);
  assert.equal(writes.reduce((sum, r) => sum + r.inserted, 0), 1);
  assert.equal((await db.walletTokenBalance.findUniqueOrThrow({ where: { chainId_tokenAddress_wallet: { chainId: 4663, tokenAddress: token, wallet } } })).balance.toFixed(0), "100");
  await assert.rejects(() => persistTransferBatch({ ...batch, fromBlock: 12n, indexedToBlock: 12n }), /cursor changed/);
  // A SQL trigger injects failure after transfer insertion but before balance/checkpoint completion.
  await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION runtime_reject_balance() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."tokenAddress" = '${token}' THEN RAISE EXCEPTION 'injected balance failure'; END IF; RETURN NEW; END $$`);
  await db.$executeRawUnsafe('CREATE TRIGGER runtime_reject_balance BEFORE UPDATE ON "WalletTokenBalance" FOR EACH ROW EXECUTE FUNCTION runtime_reject_balance()');
  try { await assert.rejects(() => persistTransferBatch({ ...batch, fromBlock: 11n, indexedToBlock: 11n, transfers: [{ ...fact, blockNumber: "11", logIndex: 1 }] })); }
  finally { await db.$executeRawUnsafe('DROP TRIGGER runtime_reject_balance ON "WalletTokenBalance"'); await db.$executeRawUnsafe('DROP FUNCTION runtime_reject_balance()'); }
  assert.equal(await db.tokenTransfer.count({ where: { tokenAddress: token } }), 1);
  assert.equal((await db.tokenTransferCursor.findUniqueOrThrow({ where: { chainId_tokenAddress: { chainId: 4663, tokenAddress: token } } })).indexedToBlock, 10n);
  const transferStore = createPrismaTransferScanStore();
  await transferStore.rewind(4663, token, 9n);
  assert.equal(await db.walletObservation.count({ where: { tokenAddress: token } }), 0);
  assert.equal(await db.walletTokenBalance.count({ where: { tokenAddress: token } }), 0);
  assert.equal(await db.holderSnapshot.count({ where: { tokenAddress: token } }), 0);
  let fork = "b", canonicalAmount = 100n;
  const readClient: TransferReadClient = { getChainId: async () => 4663, getBlockNumber: async () => 12n, getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)), hash: `0x${fork.repeat(64)}` }), getLogs: async () => [{ blockNumber: 10n, logIndex: 0, transactionHash: fact.txHash as `0x${string}`, topics: encodeEventTopics({ abi: [ERC20_TRANSFER_EVENT], eventName: "Transfer", args: { from: zero as `0x${string}`, to: wallet as `0x${string}` } }) as `0x${string}`[], data: encodeAbiParameters([{ type: "uint256" }], [canonicalAmount]) }] };
  const replay = await runTransferScan({ client: readClient, chainId: 4663, tokenAddress: token, tokenStartBlock: 10n, confirmations: 2n, batchSize: 10n, decimals: 0, totalSupplyRaw: null, store: transferStore });
  assert.equal(replay.inserted, 1);
  assert.equal((await db.walletTokenBalance.findFirstOrThrow({ where: { tokenAddress: token } })).balance.toFixed(0), "100");
  fork = "c"; canonicalAmount = 200n;
  const replaced = await runTransferScan({ client: readClient, chainId: 4663, tokenAddress: token, tokenStartBlock: 10n, confirmations: 2n, batchSize: 10n, decimals: 0, totalSupplyRaw: null, store: transferStore });
  assert.equal(replaced.rewound, true);
  assert.equal((await db.walletTokenBalance.findFirstOrThrow({ where: { tokenAddress: token } })).balance.toFixed(0), "200");
  const snapshotToken = "0x" + "7".repeat(40);
  await persistTransferBatch({ ...batch, tokenAddress: snapshotToken, completeness: "partial", transfers: [{ ...fact, tokenAddress: snapshotToken, txHash: "0x" + "7".repeat(64) }] });
  await persistTransferBatch({ ...batch, tokenAddress: snapshotToken, fromBlock: 11n, indexedToBlock: 11n, transfers: [] });
  const snapshot = await db.holderSnapshot.findFirstOrThrow({ where: { tokenAddress: snapshotToken } });
  assert.equal(await db.holderSnapshot.count({ where: { tokenAddress: snapshotToken } }), 1);
  assert.equal(snapshot.completeness, "complete");
  assert.equal(snapshot.holderCount, 1);
  console.log("PASS PostgreSQL transfer concurrency, atomic rollback, cursor gaps, reorg derivative invalidation and replay");
  await db.$disconnect();
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
