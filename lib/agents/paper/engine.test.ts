import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { AUTONOMOUS_TRADER, TRADE_COPILOT, AGENTS } from "@/lib/agents/catalog";
import { reviewExecutionGate } from "@/lib/agents/live/review/execution-gate";
import { classifyPool, indexedMarket } from "@/lib/agents/paper/eligibility";
import { FixtureEvidenceProvider } from "@/lib/agents/paper/evidence";
import { approveCopilotProposal, createAuthorization, prepareCopilotProposal, recordConsent, setRunStatus, simulateAutopilot } from "@/lib/agents/paper/engine";
import { MemoryPaperStore } from "@/lib/agents/paper/memory-store";
import { permissionExpanded, resolvePolicy } from "@/lib/agents/paper/policy";
import type { PoolEvidence } from "@/lib/agents/paper/eligibility";
import { REQUIRED_ACKS } from "@/lib/agents/paper/legal";

const OWNER = `usr_${"ab".repeat(32)}`;
const OTHER = `usr_${"cd".repeat(32)}`;
const POOL = "0x1111111111111111111111111111111111111111";
const POOL_B = "0x3333333333333333333333333333333333333333";
const TOKEN = "0x2222222222222222222222222222222222222222";
const NOW = new Date("2026-12-09T12:00:00.000Z");
const FRESH = "2026-12-09T11:50:00.000Z";
const STALE = "2026-12-09T10:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}
function acks() {
  return Object.fromEntries(REQUIRED_ACKS.map((key) => [key, true]));
}
function evidence(patch: Partial<PoolEvidence> = {}): PoolEvidence {
  return {
    trust: "trusted-server",
    poolId: POOL,
    tokenAddress: TOKEN,
    chainId: 4663,
    source: "liquidity-snapshot",
    status: "GRADUATED",
    liquidityUsd: "250000",
    liquidityObservedAt: FRESH,
    priceUsd: "2",
    priceObservedAt: FRESH,
    baseDecimals: 18,
    indexedOnly: false,
    ...patch,
  };
}

async function opened(store: MemoryPaperStore, slug: "autonomous-trader" | "trade-copilot" = "autonomous-trader", policy: unknown = {}) {
  const ctx = { newId: ids() };
  assert.equal((await recordConsent(store, ctx, { ownerId: OWNER, acknowledgements: acks(), now: NOW })).ok, true);
  const created = await createAuthorization(store, ctx, {
    ownerId: OWNER,
    slug,
    allocatedUsd: "1000",
    policy,
    approvedPoolIds: [POOL],
    approvedTokenAddresses: [TOKEN],
    now: NOW,
  });
  assert.equal(created.ok, true);
  if (!created.ok) throw new Error("auth");
  return { ctx, created };
}

describe("catalog and execution gate", () => {
  it("keeps both agents unable to execute or prepare a chain transaction", () => {
    assert.equal(TRADE_COPILOT.canExecute, false);
    assert.equal(TRADE_COPILOT.canPrepareTransaction, false);
    assert.equal(AUTONOMOUS_TRADER.canExecute, false);
    assert.equal(AUTONOMOUS_TRADER.canPrepareTransaction, false);
    assert.ok(AGENTS.every((agent) => agent.canExecute === false && agent.canPrepareTransaction === false));
    const engine = readFileSync(new URL("./engine.ts", import.meta.url), "utf8");
    assert.equal(engine.includes("reviewExecutionGate"), false);
    assert.equal(reviewExecutionGate({ VERCEL: "1" }).state, "LOCKED");
    assert.equal(reviewExecutionGate({}).state, "LOCKED");
  });
});

describe("eligibility", () => {
  it("does not treat an indexed market as eligible", () => {
    const client = classifyPool(indexedMarket(POOL), NOW);
    assert.equal(client.verdict, "UNKNOWN");
    assert.ok(client.reasons.includes("EVIDENCE_NOT_TRUSTED"));
    const indexed = classifyPool(evidence({ indexedOnly: true, status: null, liquidityUsd: null, liquidityObservedAt: null, priceUsd: null, priceObservedAt: null }), NOW);
    assert.equal(indexed.verdict, "UNKNOWN");
    assert.ok(indexed.reasons.includes("NOT_EXPLICITLY_ELIGIBLE"));
  });
  it("blocks stale and unknown liquidity", () => {
    assert.equal(classifyPool(evidence({ liquidityObservedAt: null }), NOW).verdict, "UNKNOWN");
    assert.equal(classifyPool(evidence({ liquidityObservedAt: STALE, priceObservedAt: STALE }), NOW).verdict, "STALE");
    assert.equal(classifyPool(evidence(), NOW).verdict, "ELIGIBLE");
  });
  it("refuses client and fixture evidence even when every other field is fresh", () => {
    const complete = evidence();
    assert.equal(classifyPool({ ...complete, trust: "client" }, NOW).verdict, "UNKNOWN");
    assert.equal(classifyPool({ ...complete, trust: "fixture" }, NOW).reasons.includes("EVIDENCE_NOT_TRUSTED"), true);
    const fixture = new FixtureEvidenceProvider().load(POOL, TOKEN);
    assert.equal(fixture.trust, "fixture");
    assert.equal(classifyPool(fixture, NOW).verdict, "UNKNOWN");
  });
});

describe("paper engine", () => {
  it("rejects a buy above 5% and exposure above 20% per pool and per token", async () => {
    const store = new MemoryPaperStore();
    const { ctx, created } = await opened(store, "autonomous-trader", { slippageBps: 0 });
    const id = created.authorization.id;
    const tooBig = await simulateAutopilot(store, ctx, cycle(id, "60", "buy-too-big"));
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) assert.equal(tooBig.code, "MAX_BUY_EXCEEDED");
    const account = store.accounts.get(id)!;
    store.positions.set(`${account.id}:${POOL}`, position(account.id, POOL, TOKEN, "150000000"));
    const pool = await simulateAutopilot(store, ctx, cycle(id, "60", "pool-exposure-1"));
    assert.equal(pool.ok, false);
    if (!pool.ok) assert.equal(pool.code, "MAX_BUY_EXCEEDED");
    store.positions.set(`${account.id}:${POOL}`, position(account.id, POOL, TOKEN, "160000000"));
    const poolHit = await simulateAutopilot(store, ctx, cycle(id, "50", "pool-exposure-2"));
    assert.equal(poolHit.ok, false);
    if (!poolHit.ok) assert.equal(poolHit.code, "POOL_EXPOSURE_EXCEEDED");
    store.positions.clear();
    store.positions.set(`${account.id}:${POOL}`, position(account.id, POOL, TOKEN, "100000000"));
    store.positions.set(`${account.id}:${POOL_B}`, position(account.id, POOL_B, TOKEN, "100000000"));
    const tokenHit = await simulateAutopilot(store, ctx, cycle(id, "50", "token-exposure-1"));
    assert.equal(tokenHit.ok, false);
    if (!tokenHit.ok) assert.equal(tokenHit.code, "TOKEN_EXPOSURE_EXCEEDED");
  });

  it("halts on a 3% daily loss and a 10% drawdown", async () => {
    const store = new MemoryPaperStore();
    const { ctx, created } = await opened(store);
    const id = created.authorization.id;
    const account = store.accounts.get(id)!;
    account.cashUsdMicro = "960000000";
    account.dayStartUsdMicro = "1000000000";
    account.highWaterUsdMicro = "1000000000";
    const daily = await simulateAutopilot(store, ctx, cycle(id, "10", "daily-loss-1"));
    assert.equal(daily.ok, false);
    if (!daily.ok) assert.equal(daily.code, "DAILY_LOSS_HALT");
    account.cashUsdMicro = "800000000";
    store.authorizations.get(id)!.status = "ACTIVE";
    const drawdown = await simulateAutopilot(store, ctx, cycle(id, "10", "drawdown-loss-1"));
    assert.equal(drawdown.ok, false);
    if (!drawdown.ok) assert.equal(drawdown.code, "DRAWDOWN_HALT");
  });

  it("defaults authorization to 7 days and rejects a longer lifetime", () => {
    const resolved = resolvePolicy({}, [POOL], [TOKEN], "1000", NOW);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    assert.equal(resolved.policy.authorizationTtlSeconds, 7 * 24 * 60 * 60);
    assert.equal(resolved.expiresAt.getTime() - NOW.getTime(), 7 * 24 * 60 * 60 * 1000);
    const longer = resolvePolicy({ authorizationTtlSeconds: 8 * 24 * 60 * 60 }, [POOL], [TOKEN], "1000", NOW);
    assert.equal(longer.ok, false);
  });

  it("requires a new authorization version when permissions expand", () => {
    const base = resolvePolicy({ authorizationTtlSeconds: 24 * 60 * 60 }, [POOL], [TOKEN], "1000", NOW);
    const wider = resolvePolicy({}, [POOL, POOL_B], [TOKEN], "2000", NOW);
    assert.equal(base.ok && wider.ok, true);
    if (!base.ok || !wider.ok) return;
    assert.equal(permissionExpanded(base.policy, wider.policy, base.allocatedUsdMicro, wider.allocatedUsdMicro), true);
    const tighter = resolvePolicy({ maxSingleBuyBps: 100, authorizationTtlSeconds: 24 * 60 * 60 }, [POOL], [TOKEN], "1000", NOW);
    assert.equal(tighter.ok, true);
    if (!tighter.ok) return;
    assert.equal(permissionExpanded(base.policy, tighter.policy, base.allocatedUsdMicro, tighter.allocatedUsdMicro), false);
  });

  it("blocks unknown liquidity, unlisted tokens, and another owner", async () => {
    const store = new MemoryPaperStore();
    const { ctx, created } = await opened(store);
    const unknown = await simulateAutopilot(store, ctx, { ...cycle(created.authorization.id, "10", "unknown-liq-1"), evidence: indexedMarket(POOL) });
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.code, "ELIGIBILITY_UNKNOWN");
    const stale = await simulateAutopilot(store, ctx, { ...cycle(created.authorization.id, "10", "stale-liq-1"), evidence: evidence({ liquidityObservedAt: STALE, priceObservedAt: STALE }) });
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.code, "ELIGIBILITY_STALE");
    const token = await simulateAutopilot(store, ctx, { ...cycle(created.authorization.id, "10", "token-list-1"), tokenAddress: POOL_B });
    assert.equal(token.ok, false);
    if (!token.ok) assert.equal(token.code, "TOKEN_NOT_AUTHORIZED");
    const other = await simulateAutopilot(store, ctx, { ...cycle(created.authorization.id, "10", "other-owner-1"), ownerId: OTHER });
    assert.equal(other.ok, false);
    if (!other.ok) assert.equal(other.code, "FORBIDDEN");
    assert.equal(store.accounts.get(created.authorization.id)?.cashUsdMicro, "1000000000");
  });

  it("fills an autopilot paper buy once and refuses a live request", async () => {
    const store = new MemoryPaperStore();
    const { ctx, created } = await opened(store, "autonomous-trader", { slippageBps: 0 });
    const live = await simulateAutopilot(store, ctx, { ...cycle(created.authorization.id, "10", "live-request-1"), execution: "live" });
    assert.equal(live.ok, false);
    if (!live.ok) assert.equal(live.code, "LIVE_TRADING_DISABLED");
    const first = await simulateAutopilot(store, ctx, cycle(created.authorization.id, "10", "paper-buy-001"));
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.match(first.intent.simulatedFillRef ?? "", /^paper:/);
    const second = await simulateAutopilot(store, ctx, cycle(created.authorization.id, "10", "paper-buy-001"));
    assert.equal(second.ok, true);
    if (second.ok) assert.equal(second.duplicate, true);
    assert.equal(store.accounts.get(created.authorization.id)?.cashUsdMicro, "990000000");
  });

  it("requires copilot approval and supports pause and stop", async () => {
    const store = new MemoryPaperStore();
    const { ctx, created } = await opened(store, "trade-copilot", { slippageBps: 0 });
    const direct = await simulateAutopilot(store, ctx, cycle(created.authorization.id, "10", "copilot-direct-1"));
    assert.equal(direct.ok, false);
    if (!direct.ok) assert.equal(direct.code, "STRATEGY_MISMATCH");
    const prepared = await prepareCopilotProposal(store, ctx, {
      ownerId: OWNER,
      authorizationId: created.authorization.id,
      poolId: POOL,
      tokenAddress: TOKEN,
      notionalUsd: "10",
      evidence: evidence(),
      now: NOW,
    });
    assert.equal(prepared.ok, true);
    if (!prepared.ok) return;
    assert.equal(store.accounts.get(created.authorization.id)?.cashUsdMicro, "1000000000");
    const approved = await approveCopilotProposal(store, ctx, { ownerId: OWNER, proposalId: prepared.proposal.id, evidence: evidence(), now: NOW });
    assert.equal(approved.ok, true);
    assert.equal(store.accounts.get(created.authorization.id)?.cashUsdMicro, "990000000");
    const auto = new MemoryPaperStore();
    const again = await opened(auto);
    const paused = await setRunStatus(auto, { ownerId: OWNER, authorizationId: again.created.authorization.id, action: "pause", now: NOW });
    assert.equal(paused.ok, true);
    const whilePaused = await simulateAutopilot(auto, again.ctx, cycle(again.created.authorization.id, "10", "paused-cycle-1"));
    assert.equal(whilePaused.ok, false);
    if (!whilePaused.ok) assert.equal(whilePaused.code, "STRATEGY_PAUSED");
    const stopped = await setRunStatus(auto, { ownerId: OWNER, authorizationId: again.created.authorization.id, action: "stop", now: NOW });
    assert.equal(stopped.ok, true);
    const resumed = await setRunStatus(auto, { ownerId: OWNER, authorizationId: again.created.authorization.id, action: "resume", now: NOW });
    assert.equal(resumed.ok, false);
    if (!resumed.ok) assert.equal(resumed.code, "TERMINAL");
  });

  it("serializes duplicate intents, double approval, and a stop racing an approval", async () => {
    const store = new MemoryPaperStore();
    const { ctx, created } = await opened(store, "autonomous-trader", { slippageBps: 0 });
    const id = created.authorization.id;
    const [first, second] = await Promise.all([
      simulateAutopilot(store, ctx, cycle(id, "10", "same-key-race")),
      simulateAutopilot(store, ctx, cycle(id, "10", "same-key-race")),
    ]);
    assert.equal([first, second].filter((item) => item.ok && item.duplicate).length, 1);
    assert.equal([...store.intents.values()].filter((row) => row.status === "SIMULATED").length, 1);
    assert.equal(store.accounts.get(id)?.cashUsdMicro, "990000000");

    const spend = new MemoryPaperStore();
    const spent = await opened(spend, "autonomous-trader", { slippageBps: 0 });
    const spendId = spent.created.authorization.id;
    const [left, right] = await Promise.all([
      simulateAutopilot(spend, spent.ctx, cycle(spendId, "10", "left-spend-001")),
      simulateAutopilot(spend, spent.ctx, cycle(spendId, "10", "right-spend-01")),
    ]);
    assert.equal([left, right].filter((item) => item.ok).length, 1);
    assert.equal(spend.accounts.get(spendId)?.cashUsdMicro, "990000000");
    const account = spend.accounts.get(spendId)!;
    assert.equal(await spend.saveAccount({ ...account, cashUsdMicro: "-1", version: account.version + 1 }), "conflict");
    assert.equal(spend.accounts.get(spendId)?.cashUsdMicro, "990000000");

    const copilot = new MemoryPaperStore();
    const desk = await opened(copilot, "trade-copilot", { slippageBps: 0 });
    const prepared = await prepareCopilotProposal(copilot, desk.ctx, {
      ownerId: OWNER,
      authorizationId: desk.created.authorization.id,
      poolId: POOL,
      tokenAddress: TOKEN,
      notionalUsd: "10",
      evidence: evidence(),
      now: NOW,
    });
    assert.equal(prepared.ok, true);
    if (!prepared.ok) return;
    const [approved, stopped] = await Promise.all([
      approveCopilotProposal(copilot, desk.ctx, { ownerId: OWNER, proposalId: prepared.proposal.id, evidence: evidence(), now: NOW }),
      setRunStatus(copilot, { ownerId: OWNER, authorizationId: desk.created.authorization.id, action: "stop", now: NOW }),
    ]);
    assert.equal(approved.ok || stopped.ok, true);
    assert.ok(BigInt(copilot.accounts.get(desk.created.authorization.id)?.cashUsdMicro ?? "0") >= 0n);
    const simulated = [...copilot.intents.values()].filter((row) => row.status === "SIMULATED");
    assert.ok(simulated.length <= 1);

    const expired = new MemoryPaperStore();
    const late = await opened(expired, "trade-copilot", { slippageBps: 0 });
    const old = await prepareCopilotProposal(expired, late.ctx, {
      ownerId: OWNER,
      authorizationId: late.created.authorization.id,
      poolId: POOL,
      tokenAddress: TOKEN,
      notionalUsd: "10",
      evidence: evidence(),
      now: new Date("2026-12-01T00:00:00.000Z"),
    });
    assert.equal(old.ok, true);
    if (!old.ok) return;
    expired.proposals.get(old.proposal.id)!.expiresAt = "2026-12-01T00:00:00.000Z";
    const tooLate = await approveCopilotProposal(expired, late.ctx, { ownerId: OWNER, proposalId: old.proposal.id, evidence: evidence(), now: NOW });
    assert.equal(tooLate.ok, false);
    if (!tooLate.ok) assert.equal(tooLate.code, "PROPOSAL_EXPIRED");

    const twice = new MemoryPaperStore();
    const desk2 = await opened(twice, "trade-copilot", { slippageBps: 0 });
    const open = await prepareCopilotProposal(twice, desk2.ctx, {
      ownerId: OWNER,
      authorizationId: desk2.created.authorization.id,
      poolId: POOL,
      tokenAddress: TOKEN,
      notionalUsd: "10",
      evidence: evidence(),
      now: NOW,
    });
    assert.equal(open.ok, true);
    if (!open.ok) return;
    const [once, again] = await Promise.all([
      approveCopilotProposal(twice, desk2.ctx, { ownerId: OWNER, proposalId: open.proposal.id, evidence: evidence(), now: NOW }),
      approveCopilotProposal(twice, desk2.ctx, { ownerId: OWNER, proposalId: open.proposal.id, evidence: evidence(), now: NOW }),
    ]);
    assert.equal([once, again].filter((item) => item.ok).length, 2);
    assert.equal([once, again].filter((item) => item.ok && item.duplicate).length, 1);
    assert.equal(twice.accounts.get(desk2.created.authorization.id)?.cashUsdMicro, "990000000");
  });
});

function cycle(authorizationId: string, notionalUsd: string, idempotencyKey: string) {
  return {
    ownerId: OWNER,
    authorizationId,
    poolId: POOL,
    tokenAddress: TOKEN,
    notionalUsd,
    idempotencyKey,
    execution: "paper" as const,
    evidence: evidence(),
    now: NOW,
  };
}

function position(accountId: string, poolId: string, tokenAddress: string, costUsdMicro: string) {
  return {
    id: `pos-${poolId}`,
    accountId,
    tokenAddress,
    poolId,
    quantityRaw: "1",
    costUsdMicro,
    markPrice1e18: (2n * 10n ** 18n).toString(),
    baseDecimals: 18,
  };
}
