import { classifyPool, type PoolEvidence } from "@/lib/agents/paper/eligibility";
import { LEGAL_BUNDLE_VERSION, consentErrors, eligibilityPlain } from "@/lib/agents/paper/legal";
import { applyBuy, buyCap, haltReason, poolCost, tokenCost } from "@/lib/agents/paper/ledger";
import { resolvePolicy } from "@/lib/agents/paper/policy";
import type { EngineResult, PaperAccount, PaperAuthorization, PaperIntent, PaperPosition, PaperProposal, RiskPolicy } from "@/lib/agents/paper/types";
import { OWNER_ID, parseUsdMicro } from "@/lib/agents/paper/units";

export type PaperStore = {
  getConsent(ownerId: string): Promise<{ id: string; bundleVersion: string } | null>;
  saveConsent(row: { id: string; ownerId: string; bundleVersion: string }): Promise<void>;
  listAuthorizations(ownerId: string): Promise<PaperAuthorization[]>;
  getAuthorization(id: string): Promise<PaperAuthorization | null>;
  insertAuthorization(row: PaperAuthorization, account: PaperAccount): Promise<void>;
  replaceAuthorization(row: PaperAuthorization, expectedStatus?: PaperAuthorization["status"]): Promise<"ok" | "conflict">;
  getAccount(authorizationId: string): Promise<PaperAccount | null>;
  saveAccount(row: PaperAccount): Promise<"ok" | "conflict">;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  listPositions(accountId: string): Promise<PaperPosition[]>;
  savePosition(row: PaperPosition): Promise<void>;
  findIntent(ownerId: string, key: string): Promise<PaperIntent | null>;
  insertIntent(row: PaperIntent): Promise<"inserted" | "duplicate">;
  getProposal(id: string): Promise<PaperProposal | null>;
  insertProposal(row: PaperProposal): Promise<void>;
  saveProposal(row: PaperProposal): Promise<void>;
};

export type EngineCtx = { newId: () => string };

const SLUGS = new Set(["trade-copilot", "autonomous-trader"]);

export async function recordConsent(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; acknowledgements: Record<string, boolean>; now: Date }): Promise<EngineResult<{ consentId: string }>> {
  return store.transaction(() => recordConsentUnlocked(store, ctx, input));
}

async function recordConsentUnlocked(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; acknowledgements: Record<string, boolean>; now: Date }): Promise<EngineResult<{ consentId: string }>> {
  if (!OWNER_ID.test(input.ownerId)) return fail("VALIDATION", "Owner id is not a Privy owner id.");
  const errors = consentErrors(input.acknowledgements);
  if (errors.length) return fail("VALIDATION", errors.join(" "));
  const id = ctx.newId();
  await store.saveConsent({ id, ownerId: input.ownerId, bundleVersion: LEGAL_BUNDLE_VERSION });
  return { ok: true, consentId: id };
}

export async function createAuthorization(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; slug: string; allocatedUsd: string; policy: unknown; approvedPoolIds: string[]; approvedTokenAddresses: string[]; now: Date }): Promise<EngineResult<{ authorization: PaperAuthorization }>> {
  return store.transaction(() => createAuthorizationUnlocked(store, ctx, input));
}

async function createAuthorizationUnlocked(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; slug: string; allocatedUsd: string; policy: unknown; approvedPoolIds: string[]; approvedTokenAddresses: string[]; now: Date }): Promise<EngineResult<{ authorization: PaperAuthorization }>> {
  if (!OWNER_ID.test(input.ownerId)) return fail("VALIDATION", "Owner id is not a Privy owner id.");
  if (!SLUGS.has(input.slug)) return fail("VALIDATION", "Strategy must be trade-copilot or autonomous-trader.");
  const consent = await store.getConsent(input.ownerId);
  if (!consent) return fail("CONSENT_REQUIRED", "Current legal acknowledgements are not on record.");
  if (consent.bundleVersion !== LEGAL_BUNDLE_VERSION) return fail("CONSENT_OUTDATED", "Consent bundle is outdated.");
  const resolved = resolvePolicy(input.policy, input.approvedPoolIds, input.approvedTokenAddresses, input.allocatedUsd, input.now);
  if (!resolved.ok) return fail("VALIDATION", resolved.message);
  const previous = (await store.listAuthorizations(input.ownerId)).filter((row) => row.slug === input.slug && row.status !== "SUPERSEDED").sort((a, b) => b.version - a.version)[0];
  if (previous && previous.status === "ACTIVE") {
    const swapped = await store.replaceAuthorization({ ...previous, status: "SUPERSEDED" }, "ACTIVE");
    if (swapped === "conflict") return fail("CONFLICT", "Another change updated this strategy. Review it and try again.");
  }
  const authorization: PaperAuthorization = {
    id: ctx.newId(),
    ownerId: input.ownerId,
    slug: input.slug as PaperAuthorization["slug"],
    strategyVersion: 1,
    policyVersion: resolved.policy.version,
    version: previous ? previous.version + 1 : 1,
    status: "ACTIVE",
    policy: resolved.policy,
    allocatedUsdMicro: resolved.allocatedUsdMicro.toString(),
    expiresAt: resolved.expiresAt.toISOString(),
    consentId: consent.id,
    haltCode: null,
    createdAt: input.now.toISOString(),
  };
  const account: PaperAccount = {
    id: ctx.newId(),
    ownerId: input.ownerId,
    authorizationId: authorization.id,
    cashUsdMicro: resolved.allocatedUsdMicro.toString(),
    allocatedUsdMicro: resolved.allocatedUsdMicro.toString(),
    highWaterUsdMicro: resolved.allocatedUsdMicro.toString(),
    dayStartUsdMicro: resolved.allocatedUsdMicro.toString(),
    dayStartDate: input.now.toISOString().slice(0, 10),
    realizedPnlUsdMicro: "0",
    lastEntryAt: null,
    version: 0,
  };
  await store.insertAuthorization(authorization, account);
  return { ok: true, authorization };
}

export async function setRunStatus(store: PaperStore, input: { ownerId: string; authorizationId: string; action: "pause" | "resume" | "stop"; now: Date }): Promise<EngineResult<{ authorization: PaperAuthorization }>> {
  return store.transaction(() => setRunStatusUnlocked(store, input));
}

async function setRunStatusUnlocked(store: PaperStore, input: { ownerId: string; authorizationId: string; action: "pause" | "resume" | "stop"; now: Date }): Promise<EngineResult<{ authorization: PaperAuthorization }>> {
  const row = await store.getAuthorization(input.authorizationId);
  if (!row) return fail("NOT_FOUND", "Authorization was not found.");
  if (row.ownerId !== input.ownerId) return fail("FORBIDDEN", "That authorization belongs to another owner.");
  if (row.status === "STOPPED" || row.status === "SUPERSEDED") return fail("TERMINAL", "This authorization cannot change.");
  if (input.action === "stop") {
    const next = { ...row, status: "STOPPED" as const };
    const swapped = await store.replaceAuthorization(next, row.status);
    if (swapped === "conflict") return fail("CONFLICT", "Another change updated this strategy. Review it and try again.");
    return { ok: true, authorization: next };
  }
  if (input.action === "pause") {
    if (row.status === "PAUSED") return { ok: true, authorization: row };
    const next = { ...row, status: "PAUSED" as const };
    const swapped = await store.replaceAuthorization(next, row.status);
    if (swapped === "conflict") return fail("CONFLICT", "Another change updated this strategy. Review it and try again.");
    return { ok: true, authorization: next };
  }
  const consent = await store.getConsent(input.ownerId);
  if (!consent || consent.bundleVersion !== LEGAL_BUNDLE_VERSION) return fail("CONSENT_REQUIRED", "Current consent is required to resume.");
  if (Date.parse(row.expiresAt) <= input.now.getTime()) return fail("AUTHORIZATION_EXPIRED", "Authorization has expired.");
  const account = await store.getAccount(row.id);
  if (!account) return fail("NOT_FOUND", "Paper account is missing.");
  const halt = haltReason(account, await store.listPositions(account.id), row.policy);
  if (halt) return fail("HALT_STILL_ACTIVE", halt.message);
  const next = { ...row, status: "ACTIVE" as const, haltCode: null };
  const swapped = await store.replaceAuthorization(next, row.status);
  if (swapped === "conflict") return fail("CONFLICT", "Another change updated this strategy. Review it and try again.");
  return { ok: true, authorization: next };
}

export async function prepareCopilotProposal(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; authorizationId: string; poolId: string; tokenAddress: string; notionalUsd: string; evidence: PoolEvidence; now: Date }): Promise<EngineResult<{ proposal: PaperProposal }>> {
  return store.transaction(() => prepareCopilotProposalUnlocked(store, ctx, input));
}

async function prepareCopilotProposalUnlocked(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; authorizationId: string; poolId: string; tokenAddress: string; notionalUsd: string; evidence: PoolEvidence; now: Date }): Promise<EngineResult<{ proposal: PaperProposal }>> {
  const loaded = await ownedActive(store, input.ownerId, input.authorizationId, "trade-copilot", input.now);
  if (!loaded.ok) return loaded;
  const eligibility = classifyPool(input.evidence, input.now);
  const notional = parseUsdMicro(input.notionalUsd);
  if (notional === null || notional <= 0n) return fail("VALIDATION", "Notional must be a positive USD decimal.");
  const proposal: PaperProposal = {
    id: ctx.newId(),
    ownerId: input.ownerId,
    poolId: input.poolId.toLowerCase(),
    tokenAddress: input.tokenAddress.toLowerCase(),
    side: "BUY",
    notionalUsdMicro: notional.toString(),
    rationale: eligibility.verdict === "ELIGIBLE"
      ? "The server checklist passed for this paper proposal. This is not a prediction and not permission to use real funds."
      : "The server does not have fresh trusted liquidity evidence for this paper proposal. This is not a prediction and not permission to use real funds.",
    status: "PROPOSED",
    expiresAt: new Date(input.now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    intentId: null,
  };
  await store.insertProposal(proposal);
  return { ok: true, proposal };
}

export async function approveCopilotProposal(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; proposalId: string; evidence: PoolEvidence; now: Date }): Promise<EngineResult<{ intent: PaperIntent; duplicate: boolean }>> {
  return store.transaction(() => approveCopilotProposalUnlocked(store, ctx, input));
}

export async function rejectCopilotProposal(store: PaperStore, input: { ownerId: string; proposalId: string; now: Date }): Promise<EngineResult<{ proposalId: string }>> {
  return store.transaction(async () => {
    const proposal = await store.getProposal(input.proposalId);
    if (!proposal) return fail("NOT_FOUND", "That paper proposal was not found.");
    if (proposal.ownerId !== input.ownerId) return fail("FORBIDDEN", "That paper proposal belongs to another person.");
    if (proposal.status !== "PROPOSED") return fail("TERMINAL", "This paper proposal is no longer waiting for approval.");
    await store.saveProposal({ ...proposal, status: "REJECTED" });
    return { ok: true, proposalId: proposal.id };
  });
}

async function approveCopilotProposalUnlocked(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; proposalId: string; evidence: PoolEvidence; now: Date }): Promise<EngineResult<{ intent: PaperIntent; duplicate: boolean }>> {
  const proposal = await store.getProposal(input.proposalId);
  if (!proposal) return fail("NOT_FOUND", "Proposal was not found.");
  if (proposal.ownerId !== input.ownerId) return fail("FORBIDDEN", "That proposal belongs to another owner.");
  if (proposal.status !== "PROPOSED" && proposal.intentId) {
    const existing = await store.findIntent(input.ownerId, `approve:${proposal.id}`);
    if (existing) return existing.status === "SIMULATED" ? { ok: true, intent: existing, duplicate: true } : { ok: false, code: existing.rejectionCode ?? "REJECTED", message: existing.rejectionReason ?? "Rejected.", intent: existing, duplicate: true };
  }
  if (proposal.status !== "PROPOSED") return fail("TERMINAL", "Proposal is not open.");
  if (Date.parse(proposal.expiresAt) <= input.now.getTime()) return fail("PROPOSAL_EXPIRED", "Proposal has expired.");
  const auth = (await store.listAuthorizations(input.ownerId)).find((row) => row.slug === "trade-copilot" && row.status === "ACTIVE");
  if (!auth) return fail("NOT_FOUND", "No active Trade Copilot authorization.");
  const settled = await settle(store, ctx, { ...input, authorizationId: auth.id, poolId: proposal.poolId, tokenAddress: proposal.tokenAddress, notionalUsdMicro: proposal.notionalUsdMicro, idempotencyKey: `approve:${proposal.id}`, execution: "paper", slug: "trade-copilot", viaApproval: true });
  if (settled.intent) await store.saveProposal({ ...proposal, status: settled.intent.status === "SIMULATED" ? "SIMULATED" : "REJECTED", intentId: settled.intent.id });
  return settled;
}

export async function simulateAutopilot(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; authorizationId: string; poolId: string; tokenAddress: string; notionalUsd: string; idempotencyKey: string; execution: "paper" | "live"; evidence: PoolEvidence; now: Date }): Promise<EngineResult<{ intent: PaperIntent; duplicate: boolean }>> {
  return store.transaction(async () => {
    const notional = parseUsdMicro(input.notionalUsd);
    if (notional === null || notional <= 0n) return fail("VALIDATION", "Notional must be a positive USD decimal.");
    return settle(store, ctx, { ...input, notionalUsdMicro: notional.toString(), slug: "autonomous-trader", viaApproval: false });
  });
}

async function settle(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; authorizationId: string; poolId: string; tokenAddress: string; notionalUsdMicro: string; idempotencyKey: string; execution: "paper" | "live"; evidence: PoolEvidence; now: Date; slug: "trade-copilot" | "autonomous-trader"; viaApproval: boolean }): Promise<EngineResult<{ intent: PaperIntent; duplicate: boolean }>> {
  if (!/^[A-Za-z0-9:_-]{8,80}$/.test(input.idempotencyKey)) return fail("VALIDATION", "Idempotency key must be 8 to 80 safe characters.");
  const existing = await store.findIntent(input.ownerId, input.idempotencyKey);
  if (existing) return existing.status === "SIMULATED" ? { ok: true, intent: existing, duplicate: true } : { ok: false, code: existing.rejectionCode ?? "REJECTED", message: existing.rejectionReason ?? "Rejected.", intent: existing, duplicate: true };
  const auth = await store.getAuthorization(input.authorizationId);
  if (!auth || auth.ownerId !== input.ownerId) return reject(store, ctx, input, null, auth ? "FORBIDDEN" : "NOT_FOUND", auth ? "That authorization belongs to another owner." : "Authorization was not found.");
  const eligibility = classifyPool(input.evidence, input.now);
  if (input.execution === "live") return reject(store, ctx, input, auth, "LIVE_TRADING_DISABLED", "Live trading is disabled. No transaction was created.");
  if (auth.slug !== input.slug) return reject(store, ctx, input, auth, "STRATEGY_MISMATCH", "This paper path does not match the authorization.");
  if (input.slug === "trade-copilot" && !input.viaApproval) return reject(store, ctx, input, auth, "COPILOT_REQUIRES_APPROVAL", "Trade Copilot fills a paper proposal only after the owner approves it.");
  const consent = await store.getConsent(input.ownerId);
  if (!consent || consent.bundleVersion !== LEGAL_BUNDLE_VERSION) return reject(store, ctx, input, auth, "CONSENT_REQUIRED", "Current consent is required.");
  if (auth.status === "PAUSED") return reject(store, ctx, input, auth, "STRATEGY_PAUSED", "Paper strategy is paused.");
  if (auth.status === "STOPPED" || auth.status === "SUPERSEDED") return reject(store, ctx, input, auth, "STRATEGY_STOPPED", "Paper strategy is stopped.");
  if (auth.status === "HALTED") return reject(store, ctx, input, auth, "STRATEGY_HALTED", "Paper strategy is halted.");
  if (auth.status === "EXPIRED" || Date.parse(auth.expiresAt) <= input.now.getTime()) return reject(store, ctx, input, auth, "AUTHORIZATION_EXPIRED", "Authorization has expired.");
  const poolId = input.poolId.toLowerCase();
  const token = input.tokenAddress.toLowerCase();
  if (!auth.policy.approvedPoolIds.includes(poolId)) return reject(store, ctx, input, auth, "POOL_NOT_AUTHORIZED", "Pool is not on the owner allowlist.");
  if (!auth.policy.approvedTokenAddresses.includes(token)) return reject(store, ctx, input, auth, "TOKEN_NOT_AUTHORIZED", "Token is not on the owner allowlist. Indexing a token does not authorize it.");
  if (eligibility.verdict !== "ELIGIBLE") return reject(store, ctx, input, auth, `ELIGIBILITY_${eligibility.verdict}`, eligibilityPlain(eligibility.verdict), eligibility);
  const account = await store.getAccount(auth.id);
  if (!account) return fail("NOT_FOUND", "Paper account is missing.");
  const positions = await store.listPositions(account.id);
  const halt = haltReason(account, positions, auth.policy);
  if (halt) {
    const halted = await store.replaceAuthorization({ ...auth, status: "HALTED", haltCode: halt.code }, auth.status);
    if (halted === "conflict") return fail("CONFLICT", "Another change updated this strategy. Review it and try again.");
    return reject(store, ctx, input, auth, halt.code, halt.message, eligibility);
  }
  const notional = BigInt(input.notionalUsdMicro);
  const allocated = BigInt(auth.allocatedUsdMicro);
  if (notional > buyCap(allocated, auth.policy)) return reject(store, ctx, input, auth, "MAX_BUY_EXCEEDED", "Paper buy exceeds the 5% single-buy cap.", eligibility);
  if (poolCost(positions, poolId) + notional > (allocated * BigInt(auth.policy.maxPoolExposureBps)) / 10_000n) {
    return reject(store, ctx, input, auth, "POOL_EXPOSURE_EXCEEDED", "Paper buy exceeds the 20% per-pool exposure cap.", eligibility);
  }
  if (tokenCost(positions, token) + notional > (allocated * BigInt(auth.policy.maxTokenExposureBps)) / 10_000n) {
    return reject(store, ctx, input, auth, "TOKEN_EXPOSURE_EXCEEDED", "Paper buy exceeds the 20% per-token exposure cap.", eligibility);
  }
  if (notional > BigInt(account.cashUsdMicro)) return reject(store, ctx, input, auth, "INSUFFICIENT_PAPER_CASH", "Paper cash is too low.", eligibility);
  if (account.lastEntryAt && input.now.getTime() - Date.parse(account.lastEntryAt) < auth.policy.minTradeIntervalSeconds * 1000) {
    return reject(store, ctx, input, auth, "TRADE_FREQUENCY", "Inside the minimum paper trade interval.", eligibility);
  }
  const fill = applyBuy(account, positions.find((row) => row.poolId === poolId) ?? null, {
    poolId,
    tokenAddress: token,
    notional,
    price1e18: eligibility.price1e18!,
    baseDecimals: eligibility.baseDecimals!,
    policy: auth.policy,
    now: input.now,
    positionId: ctx.newId(),
  });
  if ("error" in fill) return reject(store, ctx, input, auth, "AMOUNT_TOO_SMALL", fill.error, eligibility);
  const intent = intentRow(ctx, input, auth, eligibility, { status: "SIMULATED", amountOutRaw: fill.amountOutRaw, rejectionCode: null, rejectionReason: null });
  const inserted = await store.insertIntent(intent);
  if (inserted === "duplicate") {
    const winner = await store.findIntent(input.ownerId, input.idempotencyKey);
    if (!winner) return { ok: false, code: "REJECTED", message: "Duplicate intent was not readable.", duplicate: true };
    return winner.status === "SIMULATED" ? { ok: true, intent: winner, duplicate: true } : { ok: false, code: winner.rejectionCode ?? "REJECTED", message: winner.rejectionReason ?? "Rejected.", intent: winner, duplicate: true };
  }
  const saved = await store.saveAccount(fill.account);
  if (saved === "conflict") return fail("CONFLICT", "The paper balance changed before this entry was saved. Nothing else was applied.");
  await store.savePosition(fill.position);
  return { ok: true, intent, duplicate: false };
}

async function ownedActive(store: PaperStore, ownerId: string, authorizationId: string, slug: PaperAuthorization["slug"], now: Date): Promise<{ ok: true; authorization: PaperAuthorization } | { ok: false; code: string; message: string }> {
  const row = await store.getAuthorization(authorizationId);
  if (!row) return fail("NOT_FOUND", "Authorization was not found.");
  if (row.ownerId !== ownerId) return fail("FORBIDDEN", "That authorization belongs to another owner.");
  if (row.slug !== slug) return fail("STRATEGY_MISMATCH", "Authorization slug does not match.");
  if (row.status !== "ACTIVE") return fail("STRATEGY_STOPPED", `Authorization is ${row.status}.`);
  if (Date.parse(row.expiresAt) <= now.getTime()) return fail("AUTHORIZATION_EXPIRED", "Authorization has expired.");
  return { ok: true, authorization: row };
}

async function reject(store: PaperStore, ctx: EngineCtx, input: { ownerId: string; idempotencyKey: string; poolId: string; tokenAddress: string; execution: "paper" | "live"; now: Date; slug: string }, auth: PaperAuthorization | null, code: string, message: string, eligibility?: { version: string; verdict: string; reasons: string[] }): Promise<EngineResult<{ intent: PaperIntent; duplicate: boolean }>> {
  const intent = intentRow(ctx, input, auth, eligibility ?? null, { status: "REJECTED", amountOutRaw: null, rejectionCode: code, rejectionReason: message });
  if (code === "FORBIDDEN" || code === "NOT_FOUND") intent.authorizationId = null;
  const inserted = await store.insertIntent(intent);
  if (inserted === "duplicate") {
    const winner = await store.findIntent(input.ownerId, input.idempotencyKey);
    if (!winner) return { ok: false, code, message, intent, duplicate: true };
    return winner.status === "SIMULATED" ? { ok: true, intent: winner, duplicate: true } : { ok: false, code: winner.rejectionCode ?? code, message: winner.rejectionReason ?? message, intent: winner, duplicate: true };
  }
  return { ok: false, code, message, intent, duplicate: false };
}

function intentRow(ctx: EngineCtx, input: { ownerId: string; idempotencyKey: string; poolId: string; tokenAddress: string; execution: "paper" | "live"; now: Date; slug: string; notionalUsdMicro?: string }, auth: PaperAuthorization | null, eligibility: { version: string; verdict: string; reasons: string[] } | null, fill: { status: "SIMULATED" | "REJECTED"; amountOutRaw: string | null; rejectionCode: string | null; rejectionReason: string | null }): PaperIntent {
  const id = ctx.newId();
  return {
    id,
    ownerId: input.ownerId,
    idempotencyKey: input.idempotencyKey,
    authorizationId: auth?.id ?? null,
    slug: input.slug,
    poolId: input.poolId.toLowerCase(),
    tokenAddress: input.tokenAddress.toLowerCase(),
    side: "BUY",
    status: fill.status,
    settlementKind: "PAPER_SIMULATION",
    executionRequested: input.execution,
    notionalUsdMicro: input.notionalUsdMicro ?? null,
    amountOutRaw: fill.amountOutRaw,
    rejectionCode: fill.rejectionCode,
    rejectionReason: fill.rejectionReason,
    eligibilityVerdict: eligibility?.verdict ?? null,
    eligibilityReasons: eligibility?.reasons ?? [],
    simulatedFillRef: fill.status === "SIMULATED" ? `paper:${id}` : null,
    createdAt: input.now.toISOString(),
  };
}

function fail(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message };
}

export function defaultPolicySnapshot(): RiskPolicy {
  return {
    version: "risk-policy.v1",
    maxSingleBuyBps: 500,
    maxPoolExposureBps: 2_000,
    maxTokenExposureBps: 2_000,
    dailyLossHaltBps: 300,
    drawdownHaltBps: 1_000,
    slippageBps: 100,
    minTradeIntervalSeconds: 300,
    authorizationTtlSeconds: 7 * 24 * 60 * 60,
    approvedPoolIds: [],
    approvedTokenAddresses: [],
  };
}
