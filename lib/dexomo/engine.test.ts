import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyPool } from "@/lib/dexomo/eligibility";
import { evidenceFromMarket } from "@/lib/dexomo/evidence";
import {
  approveProposal,
  createAuthorization,
  pauseAuthorization,
  prepareProposal,
  readDesk,
  recordConsent,
  resumeAuthorization,
  simulateCycle,
  stopAuthorization,
} from "@/lib/dexomo/engine";
import { LEGAL_BUNDLE_VERSION, LEGAL_DOCUMENTS, emptyAcknowledgements } from "@/lib/dexomo/legal";
import { MemoryTradingStore } from "@/lib/dexomo/memory-store";
import type { PoolEvidence } from "@/lib/dexomo/records";
import type { EngineContext } from "@/lib/dexomo/engine";
import { formatUsdMicro, parseUsdMicro, tokensForBuy } from "@/lib/dexomo/units";

const PAIR = "0x1111111111111111111111111111111111111111";
const WALLET = "0xabababababababababababababababababababab";
const OTHER = "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd";
const NOW = new Date("2026-12-09T12:00:00.000Z");
const FRESH = "2026-12-09T11:50:00.000Z";
const STALE = "2026-12-09T10:00:00.000Z";

function ids(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

function context(flags?: Partial<EngineContext["flags"]>): EngineContext {
  return { newId: ids(), flags: { liveTradingRequested: false, autopilotLiveRequested: false, ...flags } };
}

function evidence(patch: Partial<PoolEvidence> = {}): PoolEvidence {
  return {
    pairId: PAIR,
    chainId: 4663,
    poolAddress: PAIR,
    status: "GRADUATED",
    hidden: false,
    flagged: false,
    quoteVerification: "VERIFIED",
    quoteStatus: "ACTIVE",
    oracleStatus: "HEALTHY",
    liquidityUsd: "250000.00",
    liquidityObservedAt: FRESH,
    priceUsd: "2",
    priceObservedAt: FRESH,
    lastTradeAt: FRESH,
    fetchedAt: FRESH,
    source: "unit-test",
    baseDecimals: 18,
    baseSymbol: "TEST",
    quoteSymbol: "USDG",
    lookupFailure: null,
    ...patch,
  };
}

async function consented(store: MemoryTradingStore, ctx: EngineContext, wallet = WALLET) {
  const recorded = await recordConsent(store, ctx, {
    actorWallet: wallet,
    sessionId: `session-${wallet}`,
    documents: LEGAL_DOCUMENTS.map((doc) => ({ id: doc.id, version: doc.version })),
    acknowledgements: {
      mayLoseAllCommittedFunds: true,
      verifiedLiquidityDoesNotGuaranteeSafetyOrExit: true,
      autonomousTradesCanLoseWithoutPerTxConfirmation: true,
      stopLossDoesNotGuaranteeMaxLoss: true,
      acceptTermsOfService: true,
      acceptFinancialRiskDisclosure: true,
      acceptAutonomousTradingRisk: true,
    },
    now: NOW,
  });
  assert.equal(recorded.ok, true);
}

async function opened(
  store: MemoryTradingStore,
  ctx: EngineContext,
  input?: { strategyId?: string; strategyVersion?: number; allocatedUsd?: string; policy?: unknown; wallet?: string },
) {
  const wallet = input?.wallet ?? WALLET;
  await consented(store, ctx, wallet);
  const created = await createAuthorization(store, ctx, {
    actorWallet: wallet,
    strategyId: input?.strategyId ?? "verified-liquidity-dca",
    strategyVersion: input?.strategyVersion ?? 1,
    allocatedUsd: input?.allocatedUsd ?? "1000",
    policy: input?.policy ?? {},
    approvedPairIds: [PAIR],
    now: NOW,
  });
  assert.equal(created.ok, true);
  if (!created.ok) throw new Error("expected authorization");
  return created;
}

describe("legal placeholders and units", () => {
  it("keeps the legal copy marked as a placeholder", () => {
    for (const doc of LEGAL_DOCUMENTS) assert.match(doc.text, /LEGAL-REVIEW PLACEHOLDER/);
    assert.equal(LEGAL_BUNDLE_VERSION, "legal-bundle.placeholder.v1");
  });

  it("parses USD without binary floating point", () => {
    assert.equal(parseUsdMicro("0.30")?.toString(), "300000");
    assert.equal(parseUsdMicro("1e2"), null);
    assert.equal(parseUsdMicro("0.0000001"), null);
    assert.equal(formatUsdMicro(300000n), "0.3");
    const tokens = tokensForBuy(100_000000n, 2n * 10n ** 18n, 18, 0);
    assert.equal(tokens, 50n * 10n ** 18n);
  });
});

describe("liquidity eligibility", () => {
  it("does not treat an indexed market payload as eligible", () => {
    const mapped = evidenceFromMarket(
      {
        pairId: PAIR,
        status: "GRADUATED",
        hidden: false,
        flagged: false,
        ammPool: PAIR,
        liquidityUsd: "250000.00",
        priceUsd: "2",
        lastTradeAt: FRESH,
        base: { symbol: "TEST" },
        quote: { symbol: "USDG", verificationLevel: "VERIFIED", status: "ACTIVE", oracleStatus: "HEALTHY" },
        dataSource: "indexer",
      },
      { generatedAt: FRESH, sources: ["indexer"], chainId: 31337 },
    );
    const result = classifyPool(mapped, NOW);
    assert.equal(result.verdict, "UNKNOWN");
    assert.ok(result.reasons.includes("LIQUIDITY_OBSERVED_AT_MISSING"));
    assert.ok(result.reasons.includes("BASE_DECIMALS_MISSING"));
    assert.notEqual(result.verdict, "ELIGIBLE");
  });

  it("blocks unknown, stale, and ineligible pools", () => {
    assert.equal(classifyPool(evidence({ liquidityObservedAt: null }), NOW).verdict, "UNKNOWN");
    assert.equal(
      classifyPool(evidence({ liquidityObservedAt: STALE, priceObservedAt: STALE, lastTradeAt: STALE, fetchedAt: STALE }), NOW).verdict,
      "STALE",
    );
    const launch = classifyPool(evidence({ status: "ACTIVE_CURVE" }), NOW);
    assert.equal(launch.verdict, "INELIGIBLE");
    assert.ok(launch.reasons.includes("NEW_LAUNCH"));
    assert.equal(classifyPool(evidence({ pairId: PAIR, poolAddress: null, status: null, liquidityUsd: null }), NOW).verdict === "ELIGIBLE", false);
  });

  it("passes only a complete fresh checklist", () => {
    const result = classifyPool(evidence(), NOW);
    assert.equal(result.verdict, "ELIGIBLE");
    assert.deepEqual(result.reasons, []);
  });
});

describe("paper strategy engine", () => {
  it("rejects missing and outdated consent", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const missing = await createAuthorization(store, ctx, {
      actorWallet: WALLET,
      strategyId: "verified-liquidity-dca",
      strategyVersion: 1,
      allocatedUsd: "1000",
      policy: {},
      approvedPairIds: [PAIR],
      now: NOW,
    });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.code, "CONSENT_REQUIRED");

    const created = await opened(store, ctx);
    store.consents[0]!.bundleVersion = "legal-bundle.placeholder.v0";
    const stale = await simulateCycle(store, ctx, cycle(created.authorization.id, "10", "stale-consent-1"));
    assert.equal(stale.ok, false);
    if (stale.ok) return;
    assert.equal(stale.code, "CONSENT_OUTDATED");
    assert.equal(stale.intent?.rejectionCode, "CONSENT_OUTDATED");
  });

  it("rejects a looser risk policy than the provisional caps", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    await consented(store, ctx);
    const created = await createAuthorization(store, ctx, {
      actorWallet: WALLET,
      strategyId: "verified-liquidity-dca",
      strategyVersion: 1,
      allocatedUsd: "1000",
      policy: { maxSingleBuyBps: 501 },
      approvedPairIds: [PAIR],
      now: NOW,
    });
    assert.equal(created.ok, false);
    if (!created.ok) assert.match(created.message, /Max single buy/);
    assert.equal((await store.listAuthorizations(WALLET)).length, 0);
  });

  it("simulates an exact paper buy and ignores a duplicate intent", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx, { allocatedUsd: "2000", policy: { slippageBps: 0 } });
    const first = await simulateCycle(store, ctx, cycle(created.authorization.id, "100", "paper-buy-100"));
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.intent.settlementKind, "PAPER_SIMULATION");
    assert.match(first.intent.simulatedFillRef ?? "", /^paper:/);
    assert.equal(first.intent.amountOutRaw, (50n * 10n ** 18n).toString());
    const account = await store.getAccount(created.authorization.id);
    assert.equal(account?.cashUsdMicro, "1900000000");
    const second = await simulateCycle(store, ctx, cycle(created.authorization.id, "100", "paper-buy-100"));
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.duplicate, true);
    assert.equal(second.intent.id, first.intent.id);
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1900000000");
    assert.equal((await store.listIntents(WALLET)).length, 1);
  });

  it("blocks ineligible, unknown, and stale liquidity", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx);
    const cases: [Partial<PoolEvidence>, string][] = [
      [{ status: "ACTIVE_CURVE" }, "ELIGIBILITY_INELIGIBLE"],
      [{ liquidityObservedAt: null }, "ELIGIBILITY_UNKNOWN"],
      [{ liquidityObservedAt: STALE, priceObservedAt: STALE, lastTradeAt: STALE, fetchedAt: STALE }, "ELIGIBILITY_STALE"],
    ];
    for (const [patch, code] of cases) {
      const result = await simulateCycle(store, ctx, { ...cycle(created.authorization.id, "10", `elig-${code}`), evidence: evidence(patch) });
      assert.equal(result.ok, false);
      if (result.ok) continue;
      assert.equal(result.code, code);
      assert.ok(result.intent?.rejectionReason);
    }
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1000000000");
  });

  it("enforces the single-buy limit, exposure, frequency, drawdown, and daily loss", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx, { policy: { maxExposureBps: 1000, slippageBps: 0 } });
    const id = created.authorization.id;
    const tooBig = await simulateCycle(store, ctx, cycle(id, "60", "too-big-buy"));
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) assert.equal(tooBig.code, "MAX_BUY_EXCEEDED");

    const account = store.accounts.get(id)!;
    store.positions.set(`${account.id}:${PAIR}`, {
      id: "pos-exposure",
      accountId: account.id,
      pairId: PAIR,
      quantityRaw: (10n * 10n ** 18n).toString(),
      costUsdMicro: "80000000",
      markPrice1e18: (2n * 10n ** 18n).toString(),
      baseDecimals: 18,
    });
    const exposure = await simulateCycle(store, ctx, cycle(id, "40", "exposure-buy"));
    assert.equal(exposure.ok, false);
    if (!exposure.ok) assert.equal(exposure.code, "MAX_EXPOSURE_EXCEEDED");
    store.positions.clear();

    const first = await simulateCycle(store, ctx, cycle(id, "10", "freq-buy-1"));
    assert.equal(first.ok, true);
    const second = await simulateCycle(store, ctx, cycle(id, "10", "freq-buy-2"));
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.code, "TRADE_FREQUENCY");

    const marked = store.accounts.get(id)!;
    marked.cashUsdMicro = "960000000";
    marked.highWaterUsdMicro = "1000000000";
    marked.dayStartUsdMicro = "1000000000";
    store.positions.clear();
    const later = new Date(NOW.getTime() + 400_000);
    const freshLater = new Date(later.getTime() - 60_000).toISOString();
    const daily = await simulateCycle(store, ctx, {
      ...cycle(id, "10", "daily-loss"),
      now: later,
      evidence: evidence({ liquidityObservedAt: freshLater, priceObservedAt: freshLater, lastTradeAt: freshLater, fetchedAt: freshLater }),
    });
    assert.equal(daily.ok, false);
    if (!daily.ok) assert.equal(daily.code, "DAILY_LOSS_HALT");
    assert.equal(store.authorizations.get(id)?.status, "HALTED");
  });

  it("halts on drawdown and simulates one protective paper exit", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx, { policy: { slippageBps: 0 } });
    const id = created.authorization.id;
    const account = store.accounts.get(id)!;
    account.cashUsdMicro = "700000000";
    account.highWaterUsdMicro = "1000000000";
    account.dayStartUsdMicro = "1000000000";
    store.positions.set(`${account.id}:${PAIR}`, {
      id: "pos-exit",
      accountId: account.id,
      pairId: PAIR,
      quantityRaw: (10n * 10n ** 18n).toString(),
      costUsdMicro: "100000000",
      markPrice1e18: (10n * 10n ** 18n).toString(),
      baseDecimals: 18,
    });
    const halted = await simulateCycle(store, ctx, { ...cycle(id, "10", "drawdown-1"), evidence: evidence({ priceUsd: "10" }) });
    assert.equal(halted.ok, false);
    if (!halted.ok) assert.equal(halted.code, "DRAWDOWN_HALT");
    assert.equal(store.authorizations.get(id)?.status, "HALTED");
    const exits = (await store.listIntents(WALLET)).filter((intent) => intent.idempotencyKey.startsWith("protective-exit:"));
    assert.equal(exits.length, 1);
    assert.equal(exits[0]?.status, "SIMULATED");
    assert.match(exits[0]?.simulatedFillRef ?? "", /^paper:/);
    assert.equal(store.positions.get(`${account.id}:${PAIR}`)?.quantityRaw, "0");
    const again = await simulateCycle(store, ctx, { ...cycle(id, "10", "drawdown-2"), evidence: evidence({ priceUsd: "10" }) });
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.code, "STRATEGY_HALTED");
    assert.equal((await store.listIntents(WALLET)).filter((intent) => intent.idempotencyKey.startsWith("protective-exit:")).length, 1);
  });

  it("rejects expired, paused, and stopped strategies", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx);
    const id = created.authorization.id;
    store.authorizations.get(id)!.expiresAt = "2026-12-01T00:00:00.000Z";
    const expired = await simulateCycle(store, ctx, cycle(id, "10", "expired-1"));
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.code, "AUTHORIZATION_EXPIRED");
    assert.equal(store.authorizations.get(id)?.status, "EXPIRED");

    const restarted = await opened(store, ctx);
    const paused = await pauseAuthorization(store, ctx, { actorWallet: WALLET, authorizationId: restarted.authorization.id, now: NOW });
    assert.equal(paused.ok, true);
    const whilePaused = await simulateCycle(store, ctx, cycle(restarted.authorization.id, "10", "paused-1"));
    assert.equal(whilePaused.ok, false);
    if (!whilePaused.ok) assert.equal(whilePaused.code, "STRATEGY_PAUSED");
    store.consents = [];
    const pauseWithoutConsent = await pauseAuthorization(store, ctx, { actorWallet: WALLET, authorizationId: restarted.authorization.id, now: NOW });
    assert.equal(pauseWithoutConsent.ok, true);
    const stopped = await stopAuthorization(store, ctx, { actorWallet: WALLET, authorizationId: restarted.authorization.id, now: NOW });
    assert.equal(stopped.ok, true);
    const whileStopped = await simulateCycle(store, ctx, cycle(restarted.authorization.id, "10", "stopped-1"));
    assert.equal(whileStopped.ok, false);
    if (!whileStopped.ok) assert.equal(whileStopped.code, "STRATEGY_STOPPED");
    const resumed = await resumeAuthorization(store, ctx, { actorWallet: WALLET, authorizationId: restarted.authorization.id, now: NOW });
    assert.equal(resumed.ok, false);
    if (!resumed.ok) assert.equal(resumed.code, "TERMINAL");
  });

  it("refuses live execution when flags are off and when they are on", async () => {
    const store = new MemoryTradingStore();
    const off = context();
    const created = await opened(store, off);
    const disabled = await simulateCycle(store, off, { ...cycle(created.authorization.id, "10", "live-off"), execution: "live" });
    assert.equal(disabled.ok, false);
    if (!disabled.ok) assert.equal(disabled.code, "LIVE_TRADING_DISABLED");
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1000000000");

    const on = context({ liveTradingRequested: true, autopilotLiveRequested: true });
    const unwired = await simulateCycle(store, on, { ...cycle(created.authorization.id, "10", "live-on-01"), execution: "live" });
    assert.equal(unwired.ok, false);
    if (!unwired.ok) assert.equal(unwired.code, "LIVE_VENUE_NOT_WIRED");
    assert.equal(unwired.intent?.settlementKind, "PAPER_SIMULATION");
    assert.equal(unwired.intent?.simulatedFillRef, null);
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1000000000");

    const stillPaper = await simulateCycle(store, on, cycle(created.authorization.id, "10", "still-paper"));
    assert.equal(stillPaper.ok, true);
    if (stillPaper.ok) assert.equal(stillPaper.intent.executionRequested, "paper");
  });

  it("isolates wallets", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx);
    const peeked = await pauseAuthorization(store, ctx, { actorWallet: OTHER, authorizationId: created.authorization.id, now: NOW });
    assert.equal(peeked.ok, false);
    if (!peeked.ok) assert.equal(peeked.code, "FORBIDDEN");
    assert.equal(store.authorizations.get(created.authorization.id)?.status, "ACTIVE");
    const intrude = await simulateCycle(store, ctx, { ...cycle(created.authorization.id, "10", "intrude-1"), actorWallet: OTHER });
    assert.equal(intrude.ok, false);
    if (!intrude.ok) assert.equal(intrude.code, "FORBIDDEN");
    assert.equal(intrude.intent?.authorizationId, null);
    const victim = await readDesk(store, WALLET);
    const attacker = await readDesk(store, OTHER);
    assert.equal(victim?.authorizations.length, 1);
    assert.equal(attacker?.authorizations.length, 0);
    assert.equal(victim?.intents.length, 0);
    assert.equal(attacker?.intents.length, 1);
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1000000000");
  });

  it("keeps agent proposals unfilled until the owner approves", async () => {
    const store = new MemoryTradingStore();
    const ctx = context();
    const created = await opened(store, ctx, { strategyId: "agent-prepared-limit", strategyVersion: 1, policy: { slippageBps: 0 } });
    const direct = await simulateCycle(store, ctx, cycle(created.authorization.id, "10", "agent-direct"));
    assert.equal(direct.ok, false);
    if (!direct.ok) assert.equal(direct.code, "AGENT_REQUIRES_APPROVAL");
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1000000000");

    const autopilot = await opened(store, ctx);
    const wrong = await prepareProposal(store, ctx, {
      actorWallet: WALLET,
      authorizationId: autopilot.authorization.id,
      pairId: PAIR,
      side: "BUY",
      notionalUsd: "10",
      evidence: evidence(),
      now: NOW,
    });
    assert.equal(wrong.ok, false);
    if (!wrong.ok) assert.equal(wrong.code, "STRATEGY_EXPERIENCE_MISMATCH");

    const prepared = await prepareProposal(store, ctx, {
      actorWallet: WALLET,
      authorizationId: created.authorization.id,
      pairId: PAIR,
      side: "BUY",
      notionalUsd: "25",
      evidence: evidence(),
      now: NOW,
    });
    assert.equal(prepared.ok, true);
    if (!prepared.ok) return;
    assert.match(prepared.proposal.rationale, /not a prediction/);
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "1000000000");
    const approved = await approveProposal(store, ctx, { actorWallet: WALLET, proposalId: prepared.proposal.id, evidence: evidence(), now: NOW });
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.match(approved.intent.simulatedFillRef ?? "", /^paper:/);
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "975000000");
    const again = await approveProposal(store, ctx, { actorWallet: WALLET, proposalId: prepared.proposal.id, evidence: evidence(), now: NOW });
    assert.equal(again.ok, true);
    if (again.ok) assert.equal(again.duplicate, true);
    assert.equal((await store.getAccount(created.authorization.id))?.cashUsdMicro, "975000000");
  });

  it("rejects an empty acknowledgement set", async () => {
    const store = new MemoryTradingStore();
    const recorded = await recordConsent(store, context(), {
      actorWallet: WALLET,
      sessionId: "session",
      documents: LEGAL_DOCUMENTS.map((doc) => ({ id: doc.id, version: doc.version })),
      acknowledgements: emptyAcknowledgements(),
      now: NOW,
    });
    assert.equal(recorded.ok, false);
    if (!recorded.ok) assert.equal(recorded.code, "VALIDATION");
    assert.equal(store.consents.length, 0);
  });
});

function cycle(authorizationId: string, notionalUsd: string, idempotencyKey: string) {
  return {
    actorWallet: WALLET,
    authorizationId,
    pairId: PAIR,
    side: "BUY" as const,
    notionalUsd,
    idempotencyKey,
    execution: "paper" as const,
    evidence: evidence(),
    now: NOW,
  };
}
