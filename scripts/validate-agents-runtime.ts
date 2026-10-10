import assert from "node:assert/strict";
import { generateKeyPair, exportSPKI, SignJWT } from "jose";
import { verifyPrivySession, authenticatedOwnerId } from "../lib/auth/privy-session";
import { deriveWalletSignals } from "../lib/agents/observations/wallet-signals";
import { createMemoryScanStore } from "../lib/agents/observations/memory-scan-store";
import { runTransferScan } from "../lib/agents/observations/transfer-scan";
import { createStrategyScheduler } from "../lib/agents/strategy";
import { MemoryStrategyStore } from "../lib/agents/strategy/store";
import { SCHEDULE_INTERVAL_MS, SCHEDULE_PRESETS } from "../lib/agents/strategy/types";
import { qualifyingSuggestion } from "../lib/agents/runtime/notifications";
import { toStrategySuggestion, rankObservation } from "../lib/agents/strategy/suggest";
import type { TokenTransferFact } from "../lib/intel/types";
import type { ChainObservation } from "../lib/agents/strategy/observations";

async function main() {
  const key = await generateKeyPair("ES256");
  const env = { NEXT_PUBLIC_PRIVY_APP_ID: "runtime-test", PRIVY_VERIFICATION_KEY: await exportSPKI(key.publicKey) };
  const jwt = (subject = "did:privy:alice", audience = "runtime-test", expires = "1h") => new SignJWT({ sid: "test-session" }).setProtectedHeader({ alg: "ES256" }).setSubject(subject).setIssuer("privy.io").setAudience(audience).setIssuedAt().setExpirationTime(expires).sign(key.privateKey);
  assert.equal((await verifyPrivySession(await jwt(), env))?.ownerId, authenticatedOwnerId("did:privy:alice"));
  assert.notEqual((await verifyPrivySession(await jwt("did:privy:bob"), env))?.ownerId, authenticatedOwnerId("did:privy:alice"));
  assert.equal(await verifyPrivySession(await jwt(undefined, "another-app"), env), null);
  assert.equal(await verifyPrivySession(await jwt(undefined, undefined, "-1s"), env), null);
  assert.equal(await verifyPrivySession("own_12345678-1234-1234-1234-123456789abc", env), null);
  assert.equal(await verifyPrivySession(await jwt("0x" + "a".repeat(40)), env), null);
  const wrongKey = await generateKeyPair("ES256");
  assert.equal(await verifyPrivySession(await jwt(), { ...env, PRIVY_VERIFICATION_KEY: await exportSPKI(wrongKey.publicKey) }), null);
  console.log("PASS Privy signature, issuer-scoped subject, audience, expiry, and forged identity rejection");

  const now = new Date("2026-10-10T12:00:00Z");
  const token = "0x" + "1".repeat(40), alice = "0x" + "2".repeat(40), bob = "0x" + "3".repeat(40), zero = "0x" + "0".repeat(40);
  const fact = (from: string, to: string, amount: string, index: number, ago = 1): TokenTransferFact => ({ chainId: 4663, tokenAddress: token, from, to, amount, txHash: "0x" + index.toString(16).padStart(64, "0"), logIndex: index, blockNumber: String(index), timestamp: new Date(now.getTime() - ago * 60 * 60_000).toISOString() });
  const rows = [fact(zero, alice, "1000", 1, 30), fact(zero, bob, "100", 2, 30), fact(bob, alice, "20", 3), fact(bob, alice, "30", 4), fact(zero, "0x" + "4".repeat(40), "50", 5)];
  const signals = deriveWalletSignals({ transfers: [...rows, rows[3], fact(alice, alice, "999999", 6)], now, decimals: 0, historyComplete: true });
  assert.ok(signals.some((s) => s.wallet === alice && s.classification === "INCREASING_POSITION" && s.netFlow === "50"));
  assert.ok(signals.some((s) => s.wallet === bob && s.classification === "DECREASING_POSITION" && s.netFlow === "-50"));
  assert.ok(signals.some((s) => s.classification === "WALLET_CONVERGENCE" && s.evidence?.walletCount === 2));
  const partial = deriveWalletSignals({ transfers: rows, now, decimals: 0 });
  assert.ok(partial.some((s) => s.classification === "ACCUMULATING"));
  assert.ok(!partial.some((s) => ["NEW_POSITION", "INCREASING_POSITION", "DECREASING_POSITION"].includes(s.classification)));
  const truncated = deriveWalletSignals({ transfers: rows, now, decimals: 0, historyComplete: true, truncated: true });
  assert.ok(!truncated.some((s) => ["BALANCE_INCREASE", "BALANCE_DECREASE", "ACCUMULATING", "DISTRIBUTING", "WALLET_CONVERGENCE", "NEW_POSITION", "INCREASING_POSITION", "DECREASING_POSITION"].includes(s.classification)));
  const entering = deriveWalletSignals({ transfers: [fact(zero, alice, "10", 1), fact(zero, bob, "20", 2)], now, decimals: 0, historyComplete: true });
  assert.ok(entering.some((s) => s.classification === "MULTIPLE_NEW_POSITIONS"));
  assert.equal(deriveWalletSignals({ transfers: [fact(zero, alice, "10", 1, 2)], now, decimals: 0, windowHours: 1 }).length, 0);
  console.log("PASS balance deltas, accumulation/distribution, positions, convergence, windows, deduplication, self-transfers, and incomplete history");

  let fork = 0;
  const scanStore = createMemoryScanStore();
  const client = { getChainId: async () => 4663, getBlockNumber: async () => 12n, getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: 1_790_000_000n + blockNumber, hash: `0x${(blockNumber + BigInt(fork)).toString(16).padStart(64, "0")}` as `0x${string}` }), getLogs: async () => [] };
  const scan = () => runTransferScan({ client, chainId: 4663, tokenAddress: token, tokenStartBlock: 10n, confirmations: 2n, batchSize: 2n, decimals: 0, totalSupplyRaw: null, store: scanStore, now });
  await scan();
  assert.equal(scanStore.snapshot().cursor?.historyComplete, false);
  assert.ok(scanStore.snapshot().cursor?.coveredTo);
  assert.equal((await scan()).status, "caught_up");
  fork++;
  assert.equal((await scan()).rewound, true); // same-height hash reorg, not only a falling head
  console.log("PASS same-height reorg and empty-range checkpoint coverage");

  for (const preset of SCHEDULE_PRESETS) {
    const store = new MemoryStrategyStore();
    let at = now;
    const scheduler = createStrategyScheduler({ store, now: () => at, provider: { id: "empty", load: async () => ({ observations: [], reason: null }) } });
    const agent = await scheduler.register({ name: "Timing", strategyType: "CUSTOM", instructions: "Watch wallet accumulation on Robinhood Chain.", schedule: preset });
    at = new Date(now.getTime() + SCHEDULE_INTERVAL_MS[preset]);
    const results = await Promise.all([scheduler.tick(), scheduler.tick()]);
    assert.equal(results.flat().length, 1);
    assert.equal((await store.listRuns()).length, 1);
    await scheduler.pause(agent.id);
    assert.equal((await store.getDefinition(agent.id))?.nextRunAt, null);
    await scheduler.resume(agent.id);
    assert.ok(Date.parse((await store.getDefinition(agent.id))!.nextRunAt!) > at.getTime());
  }
  const store = new MemoryStrategyStore();
  const scheduler = createStrategyScheduler({ store, now: () => now, provider: { id: "failure", load: async () => { throw new Error("failure"); } } });
  const agent = await scheduler.register({ name: "Failure", strategyType: "CUSTOM", instructions: "Watch wallet accumulation.", schedule: "5m" });
  await store.updateDefinition(agent.id, { nextRunAt: now.toISOString() });
  const failed = await scheduler.tick();
  assert.equal(failed[0]?.status, "FAILED");
  assert.equal((await scheduler.tick()).length, 0);
  assert.equal((await store.getDefinition(agent.id))?.nextRunAt, new Date(now.getTime() + 300_000).toISOString());
  let loads = 0;
  let pollNow = now;
  const polling = createStrategyScheduler({ store, now: () => pollNow, provider: { id: "poll", load: async () => { loads++; return { observations: [], reason: null }; } } });
  const running = polling.start(1000);
  await new Promise((resolve) => setTimeout(resolve, 30));
  pollNow = new Date(now.getTime() + 300_000);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  running.stop();
  assert.equal(loads, 1);
  console.log("PASS all schedule presets, automatic polling, overlap, pause/resume, terminal failure and no hot loop");

  const observation = { id: "asset", symbol: "T", assetType: "TOKEN", subjectKind: "TOKEN", subjectRef: token, quoteAsset: bob, quoteSymbol: "Q", creator: alice, liquidityUsd: 100000, whaleAccumulationWallets: 2, listedOnPairFi: true } as ChainObservation;
  const ranked = rankObservation({ observation, signals: [], score: 90, strategy: agent.compiled });
  const a = toStrategySuggestion({ ranked, agentId: agent.id, runId: "run", strategyType: "CUSTOM", now })!;
  const b = toStrategySuggestion({ ranked, agentId: agent.id, runId: "run", strategyType: "CUSTOM", now: new Date(now.getTime() + 1000) })!;
  assert.equal(a.id, b.id);
  assert.equal(qualifyingSuggestion(a), false); // no supporting signals
  assert.equal(qualifyingSuggestion({ ...a, confidence: 80 }), true);
  assert.equal(qualifyingSuggestion({ ...a, confidence: 80, suggestedAction: "WATCH" }), false);
  console.log("PASS deterministic suggestion retry identity and qualification policy");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
