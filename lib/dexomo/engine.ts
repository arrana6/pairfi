import { classifyPool } from "@/lib/dexomo/eligibility";
import { LEGAL_BUNDLE_VERSION, acknowledgementErrors, documentErrors } from "@/lib/dexomo/legal";
import { applyBuy, applySell, checkHalts, exposureCap, rollDay, singleBuyCap } from "@/lib/dexomo/paper";
import { pairAllowed, resolvePolicy } from "@/lib/dexomo/policy";
import type {
  ActivityRecord,
  AgentProposalRecord,
  ConsentRecord,
  EligibilityResult,
  EngineResult,
  PaperAccountRecord,
  PaperPositionRecord,
  PoolEvidence,
  RiskPolicy,
  StrategyAuthorizationRecord,
  TradeIntentRecord,
  TradeSide,
  TradingExperience,
} from "@/lib/dexomo/records";
import { findStrategy } from "@/lib/dexomo/strategies";
import type { SimulationCommit, TradingStore } from "@/lib/dexomo/store";
import type { TradingFlags } from "@/lib/dexomo/flags";
import { parseUsdMicro } from "@/lib/dexomo/units";

export type EngineContext = {
  newId: () => string;
  flags: TradingFlags;
};

const KEY = /^[A-Za-z0-9:_-]{8,80}$/;
const WALLET = /^0x[0-9a-f]{40}$/;

export async function recordConsent(
  store: TradingStore,
  ctx: EngineContext,
  input: {
    actorWallet: string;
    sessionId: string;
    documents: { id: string; version: string }[];
    acknowledgements: Record<string, boolean>;
    now: Date;
  },
): Promise<EngineResult<{ consent: ConsentRecord }>> {
  const wallet = normalizeWallet(input.actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  if (!input.sessionId) return fail("VALIDATION", "Consent requires a verified trading session. A checkbox alone is not a record.");
  const errors = [...documentErrors(input.documents), ...acknowledgementErrors(input.acknowledgements)];
  if (errors.length) return fail("VALIDATION", errors.join(" "));
  const consent: ConsentRecord = {
    id: ctx.newId(),
    wallet,
    sessionId: input.sessionId,
    bundleVersion: LEGAL_BUNDLE_VERSION,
    documents: input.documents.map((doc) => ({ id: doc.id, version: doc.version })),
    acknowledgements: { ...input.acknowledgements },
    acceptedAt: input.now.toISOString(),
  };
  await store.saveConsent(consent);
  await store.appendActivity(activity(ctx, wallet, null, null, "CONSENT_RECORDED", `Recorded consent ${LEGAL_BUNDLE_VERSION}.`, input.now));
  return { ok: true, consent };
}

export async function createAuthorization(
  store: TradingStore,
  ctx: EngineContext,
  input: {
    actorWallet: string;
    strategyId: string;
    strategyVersion: number;
    allocatedUsd: string;
    policy: unknown;
    approvedPairIds: string[];
    now: Date;
  },
): Promise<EngineResult<{ authorization: StrategyAuthorizationRecord; account: PaperAccountRecord }>> {
  const wallet = normalizeWallet(input.actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  const consent = await requireConsent(store, wallet);
  if (!consent.ok) return consent;
  const strategy = findStrategy(input.strategyId, input.strategyVersion);
  if (!strategy) return fail("VALIDATION", "Strategy must be one of the predefined strategy ids and versions.");
  const resolved = resolvePolicy(input.policy, input.approvedPairIds, input.allocatedUsd, input.now);
  if (!resolved.ok) return fail("VALIDATION", resolved.message);
  const nowIso = input.now.toISOString();
  const authorization: StrategyAuthorizationRecord = {
    id: ctx.newId(),
    wallet,
    strategyId: strategy.id,
    strategyVersion: strategy.version,
    experience: strategy.experience,
    policyVersion: resolved.value.policy.version,
    status: "ACTIVE",
    policy: resolved.value.policy,
    allocatedUsdMicro: resolved.value.allocatedUsdMicro.toString(),
    expiresAt: resolved.value.expiresAt.toISOString(),
    consentRecordId: consent.consent.id,
    haltCode: null,
    protectiveExitIntentId: null,
    pausedAt: null,
    stoppedAt: null,
    createdAt: nowIso,
    version: 0,
  };
  const account: PaperAccountRecord = {
    id: ctx.newId(),
    wallet,
    authorizationId: authorization.id,
    cashUsdMicro: resolved.value.allocatedUsdMicro.toString(),
    allocatedUsdMicro: resolved.value.allocatedUsdMicro.toString(),
    highWaterUsdMicro: resolved.value.allocatedUsdMicro.toString(),
    dayStartUsdMicro: resolved.value.allocatedUsdMicro.toString(),
    dayStartDate: input.now.toISOString().slice(0, 10),
    realizedPnlUsdMicro: "0",
    lastEntryAt: null,
    version: 0,
    createdAt: nowIso,
  };
  await store.insertAuthorization(authorization, account);
  await store.appendActivity(
    activity(ctx, wallet, authorization.id, null, "AUTHORIZATION_CREATED", `Authorized paper strategy ${strategy.id} v${strategy.version}. Live trading is not included.`, input.now),
  );
  return { ok: true, authorization, account };
}

export async function pauseAuthorization(
  store: TradingStore,
  ctx: EngineContext,
  input: { actorWallet: string; authorizationId: string; now: Date },
): Promise<EngineResult<{ authorization: StrategyAuthorizationRecord }>> {
  const loaded = await loadOwned(store, input.actorWallet, input.authorizationId);
  if (!loaded.ok) return loaded;
  if (loaded.authorization.status === "STOPPED" || loaded.authorization.status === "EXPIRED") {
    return fail("TERMINAL", "A stopped or expired strategy cannot be paused.");
  }
  if (loaded.authorization.status === "PAUSED") return { ok: true, authorization: loaded.authorization };
  const next: StrategyAuthorizationRecord = {
    ...loaded.authorization,
    status: "PAUSED",
    pausedAt: input.now.toISOString(),
    version: loaded.authorization.version + 1,
  };
  const swapped = await store.replaceAuthorization(next);
  if (swapped !== "ok") return fail("CONFLICT", "Retry pausing this strategy.");
  await store.appendActivity(activity(ctx, loaded.wallet, next.id, null, "AUTHORIZATION_PAUSED", "Paper strategy paused. New simulations are blocked.", input.now));
  return { ok: true, authorization: next };
}

export async function stopAuthorization(
  store: TradingStore,
  ctx: EngineContext,
  input: { actorWallet: string; authorizationId: string; now: Date },
): Promise<EngineResult<{ authorization: StrategyAuthorizationRecord }>> {
  const loaded = await loadOwned(store, input.actorWallet, input.authorizationId);
  if (!loaded.ok) return loaded;
  if (loaded.authorization.status === "STOPPED") return { ok: true, authorization: loaded.authorization };
  const next: StrategyAuthorizationRecord = {
    ...loaded.authorization,
    status: "STOPPED",
    stoppedAt: input.now.toISOString(),
    version: loaded.authorization.version + 1,
  };
  const swapped = await store.replaceAuthorization(next);
  if (swapped !== "ok") return fail("CONFLICT", "Retry stopping this strategy.");
  await store.appendActivity(activity(ctx, loaded.wallet, next.id, null, "AUTHORIZATION_STOPPED", "Paper strategy stopped. It cannot be resumed.", input.now));
  return { ok: true, authorization: next };
}

export async function resumeAuthorization(
  store: TradingStore,
  ctx: EngineContext,
  input: { actorWallet: string; authorizationId: string; now: Date },
): Promise<EngineResult<{ authorization: StrategyAuthorizationRecord }>> {
  const loaded = await loadOwned(store, input.actorWallet, input.authorizationId);
  if (!loaded.ok) return loaded;
  const auth = loaded.authorization;
  if (auth.status === "STOPPED" || auth.status === "EXPIRED") return fail("TERMINAL", "A stopped or expired strategy cannot be resumed.");
  const consent = await requireConsent(store, loaded.wallet);
  if (!consent.ok) return consent;
  if (Date.parse(auth.expiresAt) <= input.now.getTime()) {
    const expired: StrategyAuthorizationRecord = { ...auth, status: "EXPIRED", version: auth.version + 1 };
    await store.replaceAuthorization(expired);
    return fail("AUTHORIZATION_EXPIRED", "This authorization has expired. Start a new one.");
  }
  const account = await store.getAccount(auth.id);
  if (!account) return fail("NOT_FOUND", "Paper account is missing.");
  const positions = await store.listPositions(account.id);
  const halts = checkHalts(account, positions, auth.policy);
  if (!halts.ok) return fail("HALT_STILL_ACTIVE", halts.message);
  if (auth.status === "ACTIVE") return { ok: true, authorization: auth };
  const next: StrategyAuthorizationRecord = { ...auth, status: "ACTIVE", haltCode: null, pausedAt: null, version: auth.version + 1 };
  const swapped = await store.replaceAuthorization(next);
  if (swapped !== "ok") return fail("CONFLICT", "Retry resuming this strategy.");
  await store.appendActivity(activity(ctx, loaded.wallet, next.id, null, "AUTHORIZATION_RESUMED", "Paper strategy resumed. Live trading stays disabled.", input.now));
  return { ok: true, authorization: next };
}

export async function simulateCycle(
  store: TradingStore,
  ctx: EngineContext,
  input: SimulateBody & { viaApproval?: boolean },
): Promise<EngineResult<{ intent: TradeIntentRecord; duplicate: boolean }>> {
  return settle(store, ctx, input);
}

export async function prepareProposal(
  store: TradingStore,
  ctx: EngineContext,
  input: {
    actorWallet: string;
    authorizationId: string;
    pairId: string;
    side: TradeSide;
    notionalUsd?: string;
    quantityRaw?: string;
    fullPosition?: boolean;
    evidence: PoolEvidence;
    now: Date;
  },
): Promise<EngineResult<{ proposal: AgentProposalRecord }>> {
  const wallet = normalizeWallet(input.actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  const loaded = await loadOwned(store, wallet, input.authorizationId);
  if (!loaded.ok) return loaded;
  const auth = loaded.authorization;
  if (auth.experience !== "AGENT") return fail("STRATEGY_EXPERIENCE_MISMATCH", "Only the Trading Agent strategy prepares proposals.");
  const consent = await requireConsent(store, wallet);
  if (!consent.ok) return consent;
  const status = statusBlock(auth, input.now);
  if (status) return fail(status.code, status.message);
  const pairId = input.pairId.toLowerCase();
  if (!pairAllowed(auth.policy, pairId)) return fail("POOL_NOT_APPROVED", "That pool is outside the approved list on this authorization.");
  const sized = parseOrder(input.side, input.notionalUsd, input.quantityRaw, input.fullPosition === true);
  if (!sized.ok) return fail("VALIDATION", sized.message);
  const eligibility = classifyPool(input.evidence, input.now);
  const proposal: AgentProposalRecord = {
    id: ctx.newId(),
    wallet,
    authorizationId: auth.id,
    pairId,
    side: input.side,
    notionalUsdMicro: sized.notionalUsdMicro,
    quantityRaw: sized.quantityRaw,
    fullPosition: sized.fullPosition,
    rationale: rationaleFor(eligibility),
    eligibilityVerdict: eligibility.verdict,
    eligibilityReasons: eligibility.reasons,
    status: "PROPOSED",
    expiresAt: new Date(input.now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    intentId: null,
    createdAt: input.now.toISOString(),
  };
  await store.insertProposal(proposal);
  await store.appendActivity(
    activity(ctx, wallet, auth.id, null, "PROPOSAL_PREPARED", `Prepared a paper proposal. Verdict ${eligibility.verdict}. No fill was simulated.`, input.now),
  );
  return { ok: true, proposal };
}

export async function rejectProposal(
  store: TradingStore,
  ctx: EngineContext,
  input: { actorWallet: string; proposalId: string; now: Date },
): Promise<EngineResult<{ proposal: AgentProposalRecord }>> {
  const wallet = normalizeWallet(input.actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  const proposal = await store.getProposal(input.proposalId);
  if (!proposal) return fail("NOT_FOUND", "Proposal was not found.");
  if (proposal.wallet !== wallet) return fail("FORBIDDEN", "That proposal belongs to another account.");
  if (proposal.status !== "PROPOSED") return fail("TERMINAL", "This proposal is no longer open.");
  const next: AgentProposalRecord = { ...proposal, status: "REJECTED" };
  await store.replaceProposal(next);
  await store.appendActivity(activity(ctx, wallet, proposal.authorizationId, null, "PROPOSAL_REJECTED", "Wallet owner rejected the paper proposal. Nothing was simulated.", input.now));
  return { ok: true, proposal: next };
}

export async function approveProposal(
  store: TradingStore,
  ctx: EngineContext,
  input: { actorWallet: string; proposalId: string; evidence: PoolEvidence; now: Date },
): Promise<
  | { ok: true; duplicate: boolean; intent: TradeIntentRecord; proposal: AgentProposalRecord }
  | { ok: false; code: string; message: string; intent?: TradeIntentRecord; duplicate?: boolean; proposal?: AgentProposalRecord }
> {
  const wallet = normalizeWallet(input.actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  const proposal = await store.getProposal(input.proposalId);
  if (!proposal) return fail("NOT_FOUND", "Proposal was not found.");
  if (proposal.wallet !== wallet) return fail("FORBIDDEN", "That proposal belongs to another account.");
  if (proposal.status === "APPROVED" && proposal.intentId) {
    const existing = await store.findIntent(wallet, `approve:${proposal.id}`);
    if (existing) {
      return existing.status === "SIMULATED"
        ? { ok: true, intent: existing, duplicate: true, proposal }
        : { ok: false, code: existing.rejectionCode ?? "REJECTED", message: existing.rejectionReason ?? "Rejected.", intent: existing, duplicate: true, proposal };
    }
  }
  if (proposal.status !== "PROPOSED") return fail("TERMINAL", "This proposal is no longer open.");
  if (Date.parse(proposal.expiresAt) <= input.now.getTime()) {
    await store.replaceProposal({ ...proposal, status: "EXPIRED" });
    return fail("PROPOSAL_EXPIRED", "This proposal has expired. Prepare a new one.");
  }
  const settled = await settle(store, ctx, {
    actorWallet: wallet,
    authorizationId: proposal.authorizationId,
    pairId: proposal.pairId,
    side: proposal.side,
    notionalUsdMicro: proposal.notionalUsdMicro,
    quantityRaw: proposal.quantityRaw,
    fullPosition: proposal.fullPosition,
    idempotencyKey: `approve:${proposal.id}`,
    execution: "paper",
    evidence: input.evidence,
    now: input.now,
    viaApproval: true,
  });
  const next: AgentProposalRecord = {
    ...proposal,
    status: settled.ok || settled.intent ? "APPROVED" : proposal.status,
    intentId: settled.intent?.id ?? proposal.intentId,
  };
  if (settled.intent) await store.replaceProposal(next);
  if (!settled.ok) return { ...settled, proposal: next };
  await store.appendActivity(activity(ctx, wallet, proposal.authorizationId, settled.intent.id, "PROPOSAL_APPROVED", "Wallet owner approved the paper proposal.", input.now));
  return { ...settled, proposal: next };
}

type SimulateBody = {
  actorWallet: string;
  authorizationId: string;
  pairId: string;
  side: TradeSide;
  notionalUsd?: string;
  notionalUsdMicro?: string | null;
  quantityRaw?: string | null;
  fullPosition?: boolean;
  idempotencyKey: string;
  execution: "paper" | "live";
  evidence: PoolEvidence;
  now: Date;
};

async function settle(
  store: TradingStore,
  ctx: EngineContext,
  input: SimulateBody & { viaApproval?: boolean },
): Promise<EngineResult<{ intent: TradeIntentRecord; duplicate: boolean }>> {
  const wallet = normalizeWallet(input.actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  if (!KEY.test(input.idempotencyKey)) return fail("VALIDATION", "Idempotency key must be 8–80 characters of letters, numbers, colon, underscore, or dash.");
  if (input.execution !== "paper" && input.execution !== "live") return fail("VALIDATION", "Execution must be paper or live.");
  const existing = await store.findIntent(wallet, input.idempotencyKey);
  if (existing) return duplicateResult(existing);

  const authRow = await store.getAuthorization(input.authorizationId);
  if (!authRow || authRow.wallet !== wallet) {
    const code = authRow ? "FORBIDDEN" : "NOT_FOUND";
    const message = authRow ? "That strategy belongs to another account." : "Strategy authorization was not found.";
    return persistRejection(store, ctx, {
      wallet,
      authorization: null,
      input,
      code,
      message,
      eligibility: null,
    });
  }

  const eligibility = classifyPool(input.evidence, input.now);
  if (input.execution === "live") {
    const code = liveCode(authRow.experience, ctx.flags);
    const message =
      code === "LIVE_TRADING_DISABLED"
        ? "Live trading is disabled. No transaction was created."
        : "Live flags are on, but Phase 1 has no broadcaster and will not sign. No transaction was created.";
    return persistRejection(store, ctx, { wallet, authorization: authRow, input, code, message, eligibility });
  }

  if (authRow.experience === "AGENT" && !input.viaApproval) {
    return persistRejection(store, ctx, {
      wallet,
      authorization: authRow,
      input,
      code: "AGENT_REQUIRES_APPROVAL",
      message: "Trading Agent orders stay proposals until the wallet owner approves them.",
      eligibility,
    });
  }
  if (authRow.experience === "MANUAL") {
    return persistRejection(store, ctx, {
      wallet,
      authorization: authRow,
      input,
      code: "MANUAL_IS_WALLET_SIGNED",
      message: "Manual trading is the existing pair-page flow. This paper endpoint does not submit it.",
      eligibility,
    });
  }

  const blocked = statusBlock(authRow, input.now);
  if (blocked) {
    const authorization = blocked.expire ? { ...authRow, status: "EXPIRED" as const, version: authRow.version + 1 } : null;
    return persistRejection(store, ctx, { wallet, authorization: authorization ?? authRow, input, code: blocked.code, message: blocked.message, eligibility, writeAuthorization: authorization });
  }

  const consent = await requireConsent(store, wallet);
  if (!consent.ok) return persistRejection(store, ctx, { wallet, authorization: authRow, input, code: consent.code, message: consent.message, eligibility });

  const pairId = input.pairId.toLowerCase();
  if (!pairAllowed(authRow.policy, pairId)) {
    return persistRejection(store, ctx, {
      wallet,
      authorization: authRow,
      input,
      code: "POOL_NOT_APPROVED",
      message: "That pool is outside the approved list on this authorization.",
      eligibility,
    });
  }

  if (input.side === "BUY" && eligibility.verdict !== "ELIGIBLE") {
    return persistRejection(store, ctx, {
      wallet,
      authorization: authRow,
      input,
      code: `ELIGIBILITY_${eligibility.verdict}`,
      message: `Auto Pilot entry blocked (${eligibility.verdict}). ${eligibility.reasons.join(", ") || "No passing checklist."}`,
      eligibility,
    });
  }

  const account = await store.getAccount(authRow.id);
  if (!account) return fail("NOT_FOUND", "Paper account is missing.");
  const baseVersion = account.version;
  const positions = await store.listPositions(account.id);
  const rolled = rollDay(account, positions, input.now);
  if (rolled === "unmarked") {
    return persistRejection(store, ctx, {
      wallet,
      authorization: authRow,
      input,
      code: "UNMARKED_POSITION",
      message: "A paper position has no usable mark, so loss limits cannot be checked.",
      eligibility,
    });
  }
  const nextAccount = rolled;
  const halts = checkHalts(nextAccount, positions, authRow.policy);
  if (!halts.ok && input.side === "BUY") {
    return haltAndMaybeExit(store, ctx, { wallet, auth: authRow, account: nextAccount, baseVersion, positions, input, eligibility, code: halts.code, message: halts.message });
  }

  const order = parseOrder(input.side, input.notionalUsd ?? microToDecimal(input.notionalUsdMicro), input.quantityRaw, input.fullPosition === true);
  if (!order.ok) return fail("VALIDATION", order.message);

  const position = positions.find((row) => row.pairId === pairId) ?? null;
  if (input.side === "BUY") {
    const notional = BigInt(order.notionalUsdMicro ?? "0");
    const allocated = BigInt(authRow.allocatedUsdMicro);
    if (notional > singleBuyCap(allocated, authRow.policy)) {
      return persistRejection(store, ctx, {
        wallet,
        authorization: authRow,
        input,
        code: "MAX_BUY_EXCEEDED",
        message: `Paper buy exceeds the ${authRow.policy.maxSingleBuyBps / 100}% single-buy limit of allocated virtual capital.`,
        eligibility,
        account: accountChanged(account, nextAccount) ? { ...nextAccount, version: baseVersion + 1 } : null,
      });
    }
    const openCost = position ? BigInt(position.costUsdMicro) : 0n;
    if (openCost + notional > exposureCap(allocated, authRow.policy)) {
      return persistRejection(store, ctx, {
        wallet,
        authorization: authRow,
        input,
        code: "MAX_EXPOSURE_EXCEEDED",
        message: `Paper buy exceeds the ${authRow.policy.maxExposureBps / 100}% exposure limit for this pool.`,
        eligibility,
        account: accountChanged(account, nextAccount) ? { ...nextAccount, version: baseVersion + 1 } : null,
      });
    }
    if (notional > BigInt(nextAccount.cashUsdMicro)) {
      return persistRejection(store, ctx, {
        wallet,
        authorization: authRow,
        input,
        code: "INSUFFICIENT_PAPER_CASH",
        message: "Paper cash is below the requested virtual notional.",
        eligibility,
        account: accountChanged(account, nextAccount) ? { ...nextAccount, version: baseVersion + 1 } : null,
      });
    }
    if (nextAccount.lastEntryAt && input.now.getTime() - Date.parse(nextAccount.lastEntryAt) < authRow.policy.minTradeIntervalSeconds * 1000) {
      return persistRejection(store, ctx, {
        wallet,
        authorization: authRow,
        input,
        code: "TRADE_FREQUENCY",
        message: "This paper buy is inside the minimum trade interval.",
        eligibility,
        account: accountChanged(account, nextAccount) ? { ...nextAccount, version: baseVersion + 1 } : null,
      });
    }
    if (!eligibility.price1e18 || eligibility.baseDecimals === null) {
      return persistRejection(store, ctx, {
        wallet,
        authorization: authRow,
        input,
        code: "ELIGIBILITY_UNKNOWN",
        message: "Observed price or base decimals are missing, so the paper buy was not priced.",
        eligibility,
      });
    }
    const fill = applyBuy({
      account: nextAccount,
      position,
      pairId,
      notionalUsdMicro: notional,
      price1e18: eligibility.price1e18,
      baseDecimals: eligibility.baseDecimals,
      policy: authRow.policy,
      now: input.now,
      newPositionId: ctx.newId(),
    });
    if ("error" in fill) return persistRejection(store, ctx, { wallet, authorization: authRow, input, code: "AMOUNT_TOO_SMALL", message: fill.error, eligibility });
    const post = checkHalts(fill.account, replacePosition(positions, fill.position), authRow.policy);
    if (!post.ok) {
      return haltAndMaybeExit(store, ctx, { wallet, auth: authRow, account: nextAccount, baseVersion, positions, input, eligibility, code: post.code, message: post.message });
    }
    const intent = filledIntent(ctx, wallet, authRow, input, eligibility, {
      status: "SIMULATED",
      notionalUsdMicro: fill.notionalUsdMicro,
      quantityRaw: null,
      amountOutRaw: fill.amountOutRaw,
      proceedsUsdMicro: null,
    });
    return persist(store, {
      intent,
      extraIntents: [],
      account: { ...fill.account, version: baseVersion + 1 },
      positions: [fill.position],
      authorization: null,
      activity: [activity(ctx, wallet, authRow.id, intent.id, "INTENT_SIMULATED", "Paper simulation filled. This is not an on-chain transaction.", input.now)],
      proposal: null,
    });
  }

  if (!position || BigInt(position.quantityRaw) <= 0n) {
    return persistRejection(store, ctx, { wallet, authorization: authRow, input, code: "NO_PAPER_POSITION", message: "There is no paper position to sell.", eligibility });
  }
  if (!eligibility.price1e18) {
    return persistRejection(store, ctx, { wallet, authorization: authRow, input, code: "PRICE_MISSING", message: "No observed price was available for this paper sell.", eligibility });
  }
  const quantity = order.fullPosition ? BigInt(position.quantityRaw) : BigInt(order.quantityRaw ?? "0");
  const fill = applySell({ account: nextAccount, position, quantityRaw: quantity, price1e18: eligibility.price1e18, policy: authRow.policy });
  if ("error" in fill) return persistRejection(store, ctx, { wallet, authorization: authRow, input, code: "SELL_REJECTED", message: fill.error, eligibility });
  const intent = filledIntent(ctx, wallet, authRow, input, eligibility, {
    status: "SIMULATED",
    notionalUsdMicro: null,
    quantityRaw: fill.quantityRaw,
    amountOutRaw: null,
    proceedsUsdMicro: fill.proceedsUsdMicro,
  });
  return persist(store, {
    intent,
    extraIntents: [],
    account: { ...fill.account, version: baseVersion + 1 },
    positions: [fill.position],
    authorization: null,
    activity: [activity(ctx, wallet, authRow.id, intent.id, "INTENT_SIMULATED", "Paper simulation sold virtual tokens. This is not an on-chain transaction.", input.now)],
    proposal: null,
  });
}

async function haltAndMaybeExit(
  store: TradingStore,
  ctx: EngineContext,
  args: {
    wallet: string;
    auth: StrategyAuthorizationRecord;
    account: PaperAccountRecord;
    baseVersion: number;
    positions: PaperPositionRecord[];
    input: SimulateBody;
    eligibility: EligibilityResult;
    code: string;
    message: string;
  },
): Promise<EngineResult<{ intent: TradeIntentRecord; duplicate: boolean }>> {
  const intent = filledIntent(ctx, args.wallet, args.auth, args.input, args.eligibility, {
    status: "REJECTED",
    notionalUsdMicro: null,
    quantityRaw: null,
    amountOutRaw: null,
    proceedsUsdMicro: null,
    rejectionCode: args.code,
    rejectionReason: args.message,
  });
  let account = args.account;
  const positions: PaperPositionRecord[] = [];
  const extraIntents: TradeIntentRecord[] = [];
  let protectiveId = args.auth.protectiveExitIntentId;
  const open = args.positions.filter((row) => BigInt(row.quantityRaw) > 0n);
  if (args.auth.policy.protectiveExit === "HALT_ENTRIES_AND_SIMULATE_FULL_EXIT" && !protectiveId && open.length && args.eligibility.price1e18) {
    const target = open[0];
    if (!target) {
      /* no position */
    } else {
      const sold = applySell({
        account,
        position: target,
        quantityRaw: BigInt(target.quantityRaw),
        price1e18: args.eligibility.price1e18,
        policy: args.auth.policy,
      });
      if (!("error" in sold)) {
        const exitIntent = filledIntent(ctx, args.wallet, args.auth, { ...args.input, side: "SELL", pairId: target.pairId, idempotencyKey: `protective-exit:${args.auth.id}` }, args.eligibility, {
          status: "SIMULATED",
          notionalUsdMicro: null,
          quantityRaw: sold.quantityRaw,
          amountOutRaw: null,
          proceedsUsdMicro: sold.proceedsUsdMicro,
          rejectionCode: null,
          rejectionReason: null,
        });
        extraIntents.push(exitIntent);
        account = sold.account;
        positions.push(sold.position);
        protectiveId = exitIntent.id;
      }
    }
  }
  const authorization: StrategyAuthorizationRecord = {
    ...args.auth,
    status: "HALTED",
    haltCode: args.code,
    protectiveExitIntentId: protectiveId,
    version: args.auth.version + 1,
  };
  return persist(store, {
    intent,
    extraIntents,
    account: { ...account, version: args.baseVersion + 1 },
    positions,
    authorization,
    activity: [
      activity(ctx, args.wallet, args.auth.id, intent.id, "INTENT_REJECTED", args.message, args.input.now),
      activity(
        ctx,
        args.wallet,
        args.auth.id,
        protectiveId,
        "PROTECTIVE_EXIT",
        protectiveId
          ? "Paper protective exit simulated and entries halted. This is not an on-chain sell and does not cap real losses."
          : "Entries halted. No priced paper position was available to simulate an exit.",
        args.input.now,
      ),
    ],
    proposal: null,
  });
}

function liveCode(experience: TradingExperience, flags: TradingFlags): "LIVE_TRADING_DISABLED" | "LIVE_VENUE_NOT_WIRED" {
  if (experience === "AUTOPILOT") {
    if (!flags.liveTradingRequested || !flags.autopilotLiveRequested) return "LIVE_TRADING_DISABLED";
    return "LIVE_VENUE_NOT_WIRED";
  }
  if (!flags.liveTradingRequested) return "LIVE_TRADING_DISABLED";
  return "LIVE_VENUE_NOT_WIRED";
}

async function persistRejection(
  store: TradingStore,
  ctx: EngineContext,
  args: {
    wallet: string;
    authorization: StrategyAuthorizationRecord | null;
    input: SimulateBody;
    code: string;
    message: string;
    eligibility: EligibilityResult | null;
    writeAuthorization?: StrategyAuthorizationRecord | null;
    account?: PaperAccountRecord | null;
  },
): Promise<EngineResult<{ intent: TradeIntentRecord; duplicate: boolean }>> {
  const intent = filledIntent(ctx, args.wallet, args.authorization, args.input, args.eligibility, {
    status: "REJECTED",
    notionalUsdMicro: null,
    quantityRaw: null,
    amountOutRaw: null,
    proceedsUsdMicro: null,
    rejectionCode: args.code,
    rejectionReason: args.message,
  });
  if (args.code === "FORBIDDEN" || args.code === "NOT_FOUND") intent.authorizationId = null;
  return persist(store, {
    intent,
    extraIntents: [],
    account: args.account ?? null,
    positions: [],
    authorization: args.writeAuthorization ?? null,
    activity: [activity(ctx, args.wallet, intent.authorizationId, intent.id, args.code.startsWith("LIVE_") ? "LIVE_TRADING_REFUSED" : "INTENT_REJECTED", args.message, args.input.now)],
    proposal: null,
  });
}

async function persist(store: TradingStore, commit: SimulationCommit): Promise<EngineResult<{ intent: TradeIntentRecord; duplicate: boolean }>> {
  const result = await store.commitSimulation(commit);
  if (!result.applied) {
    if (result.conflict) return fail("CONFLICT", "Another update changed this paper account. Retry the simulation.");
    return duplicateResult(result.intent);
  }
  if (commit.intent.status === "SIMULATED") return { ok: true, intent: commit.intent, duplicate: false };
  return { ok: false, code: commit.intent.rejectionCode ?? "REJECTED", message: commit.intent.rejectionReason ?? "Rejected.", intent: commit.intent, duplicate: false };
}

function duplicateResult(intent: TradeIntentRecord): EngineResult<{ intent: TradeIntentRecord; duplicate: boolean }> {
  if (intent.status === "SIMULATED") return { ok: true, intent, duplicate: true };
  return { ok: false, code: intent.rejectionCode ?? "REJECTED", message: intent.rejectionReason ?? "Rejected.", intent, duplicate: true };
}

function filledIntent(
  ctx: EngineContext,
  wallet: string,
  authorization: StrategyAuthorizationRecord | null,
  input: SimulateBody,
  eligibility: EligibilityResult | null,
  fill: {
    status: "SIMULATED" | "REJECTED";
    notionalUsdMicro: string | null;
    quantityRaw: string | null;
    amountOutRaw: string | null;
    proceedsUsdMicro: string | null;
    rejectionCode?: string | null;
    rejectionReason?: string | null;
  },
): TradeIntentRecord {
  const id = ctx.newId();
  return {
    id,
    wallet,
    idempotencyKey: input.idempotencyKey,
    authorizationId: authorization?.id ?? null,
    experience: authorization?.experience ?? "AUTOPILOT",
    strategyId: authorization?.strategyId ?? null,
    strategyVersion: authorization?.strategyVersion ?? null,
    pairId: input.pairId.toLowerCase(),
    side: input.side,
    status: fill.status,
    settlementKind: "PAPER_SIMULATION",
    executionRequested: input.execution,
    notionalUsdMicro: fill.notionalUsdMicro,
    quantityRaw: fill.quantityRaw,
    amountOutRaw: fill.amountOutRaw,
    proceedsUsdMicro: fill.proceedsUsdMicro,
    rejectionCode: fill.rejectionCode ?? null,
    rejectionReason: fill.rejectionReason ?? null,
    eligibilityVersion: eligibility?.version ?? null,
    eligibilityVerdict: eligibility?.verdict ?? null,
    eligibilityReasons: eligibility?.reasons ?? [],
    simulatedFillRef: fill.status === "SIMULATED" ? `paper:${id}` : null,
    createdAt: input.now.toISOString(),
  };
}

function activity(ctx: EngineContext, wallet: string, authorizationId: string | null, intentId: string | null, kind: string, message: string, now: Date): ActivityRecord {
  return { id: ctx.newId(), wallet, authorizationId, intentId, kind, message, createdAt: now.toISOString() };
}

function statusBlock(auth: StrategyAuthorizationRecord, now: Date): { code: string; message: string; expire?: boolean } | null {
  if (auth.status === "STOPPED") return { code: "STRATEGY_STOPPED", message: "This paper strategy is stopped." };
  if (auth.status === "PAUSED") return { code: "STRATEGY_PAUSED", message: "This paper strategy is paused." };
  if (auth.status === "HALTED") return { code: "STRATEGY_HALTED", message: `This paper strategy is halted (${auth.haltCode ?? "halt"}).` };
  if (auth.status === "EXPIRED" || Date.parse(auth.expiresAt) <= now.getTime()) {
    return { code: "AUTHORIZATION_EXPIRED", message: "This authorization has expired.", expire: auth.status !== "EXPIRED" };
  }
  return null;
}

async function loadOwned(
  store: TradingStore,
  actorWallet: string,
  authorizationId: string,
): Promise<{ ok: true; wallet: string; authorization: StrategyAuthorizationRecord } | { ok: false; code: string; message: string }> {
  const wallet = normalizeWallet(actorWallet);
  if (!wallet) return fail("VALIDATION", "Wallet is not a valid address.");
  const authorization = await store.getAuthorization(authorizationId);
  if (!authorization) return fail("NOT_FOUND", "Strategy authorization was not found.");
  if (authorization.wallet !== wallet) return fail("FORBIDDEN", "That strategy belongs to another account.");
  return { ok: true, wallet, authorization };
}

async function requireConsent(store: TradingStore, wallet: string): Promise<{ ok: true; consent: ConsentRecord } | { ok: false; code: string; message: string }> {
  const consent = await store.getConsent(wallet);
  if (!consent) return fail("CONSENT_REQUIRED", "Terms, financial-risk, and autonomous-trading acknowledgements are not on record for this wallet.");
  if (consent.bundleVersion !== LEGAL_BUNDLE_VERSION) {
    return fail("CONSENT_OUTDATED", `Consent is for ${consent.bundleVersion}, not ${LEGAL_BUNDLE_VERSION}. Accept the current placeholders again.`);
  }
  return { ok: true, consent };
}

function parseOrder(
  side: TradeSide,
  notionalUsd: string | null | undefined,
  quantityRaw: string | null | undefined,
  fullPosition: boolean,
): { ok: true; notionalUsdMicro: string | null; quantityRaw: string | null; fullPosition: boolean } | { ok: false; message: string } {
  if (side === "BUY") {
    if (!notionalUsd) return { ok: false, message: "A paper buy needs a USD notional." };
    const micro = parseUsdMicro(notionalUsd);
    if (micro === null || micro <= 0n) return { ok: false, message: "Notional must be a positive USD decimal with at most 6 fractional digits." };
    return { ok: true, notionalUsdMicro: micro.toString(), quantityRaw: null, fullPosition: false };
  }
  if (fullPosition) return { ok: true, notionalUsdMicro: null, quantityRaw: null, fullPosition: true };
  if (!quantityRaw || !/^\d+$/.test(quantityRaw) || BigInt(quantityRaw) <= 0n) {
    return { ok: false, message: "A paper sell needs a raw token quantity or a full-position flag." };
  }
  return { ok: true, notionalUsdMicro: null, quantityRaw, fullPosition: false };
}

function microToDecimal(micro: string | null | undefined): string | undefined {
  if (!micro) return undefined;
  const negative = micro.startsWith("-");
  const value = negative ? micro.slice(1) : micro;
  const padded = value.padStart(7, "0");
  const whole = padded.slice(0, -6);
  const frac = padded.slice(-6).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

function rationaleFor(eligibility: EligibilityResult): string {
  const reasons = eligibility.reasons.length ? eligibility.reasons.join(", ") : "none";
  const text = `Eligibility ${eligibility.version} verdict ${eligibility.verdict}. Reason codes: ${reasons}. This report only restates the checklist. It is not a prediction, not a recommendation, and not permission to use real funds.`;
  return text.slice(0, 1000);
}

function accountChanged(before: PaperAccountRecord, after: PaperAccountRecord): boolean {
  return before.dayStartDate !== after.dayStartDate || before.dayStartUsdMicro !== after.dayStartUsdMicro;
}

function replacePosition(positions: PaperPositionRecord[], next: PaperPositionRecord): PaperPositionRecord[] {
  const rest = positions.filter((row) => row.pairId !== next.pairId);
  return [...rest, next];
}

function normalizeWallet(wallet: string): string | null {
  const value = wallet.trim().toLowerCase();
  return WALLET.test(value) ? value : null;
}

function fail(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message };
}

export async function readDesk(store: TradingStore, wallet: string) {
  const normalized = normalizeWallet(wallet);
  if (!normalized) return null;
  const [consent, authorizations, intents, activity, proposals] = await Promise.all([
    store.getConsent(normalized),
    store.listAuthorizations(normalized),
    store.listIntents(normalized),
    store.listActivity(normalized),
    store.listProposals(normalized),
  ]);
  const accounts = await Promise.all(authorizations.map(async (authorization) => store.getAccount(authorization.id)));
  const positions = await Promise.all(accounts.filter((account): account is PaperAccountRecord => !!account).map(async (account) => store.listPositions(account.id)));
  return {
    wallet: normalized,
    consent,
    authorizations,
    accounts: accounts.filter((account): account is PaperAccountRecord => !!account),
    positions: positions.flat(),
    intents,
    activity,
    proposals,
  };
}

export function isRiskPolicy(value: unknown): value is RiskPolicy {
  return Boolean(value && typeof value === "object" && (value as RiskPolicy).version === "risk-policy.v1");
}
