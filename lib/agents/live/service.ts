import { randomUUID } from "node:crypto";
import { Prisma, prisma } from "@/lib/db";
import { activeChain } from "@/lib/chain/config";
import { decideAdminReview, decideApproval, displayProposalStatus, V1_APPROVAL_POLICY, type ApprovalMode } from "@/lib/agents/live/builder/approval";
import { readChainSnapshot } from "@/lib/agents/live/builder/chain-reader";
import { evaluatePreflight, type ChainSnapshot, type PreflightReport } from "@/lib/agents/live/builder/preflight";
import { secondaryPairPath } from "@/lib/agents/live/builder/handoff";
import { pairFiSecondaryPairStrategy, type PreparedCreation } from "@/lib/agents/live/builder/strategy";
import { generatePairScoutSuggestions } from "@/lib/agents/live/scout/generate";
import type { NativePairSignal, QuoteCandidate } from "@/lib/agents/live/scout/signals";
import { createExternalStockTrendProvider } from "@/lib/agents/live/trends/external-stock";
import type { TrendResult } from "@/lib/agents/live/trends/provider";
import {
  normalizeAgentAddress,
  withSuggestionExpiry,
  type AgentKind,
  type AgentSuggestion,
  type PairCategory,
  type ProposalStatus,
  type SuggestionStatus,
} from "@/lib/agents/live/types";

const STOCK_TYPES = new Set(["STOCK_TOKEN", "ETF", "RWA"]);
const STICKY = new Set<SuggestionStatus>(["REVIEWING", "APPROVED", "REJECTED", "AWAITING_CREATOR", "CREATED"]);

export type ScoutFeed = {
  available: boolean;
  reason: string | null;
  notes: string[];
  external: TrendResult;
  suggestions: AgentSuggestion[];
};

export type ProposalView = {
  id: string;
  suggestionId: string | null;
  sourceAgent: AgentKind;
  sourceSignals: unknown;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  category: PairCategory;
  status: ProposalStatus;
  storedStatus: ProposalStatus;
  approvalPolicy: ApprovalMode;
  approvedBy: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  createdAt: string;
  expiresAt: string;
  executedTxHash: string | null;
  executedPairId: string | null;
  creator: string | null;
  report: PreflightReport;
  prepared: PreparedCreation;
  secondaryPairHref: string | null;
  label: "Suggested by PairFi AI" | "Created from PairFi AI suggestion" | null;
};

export function approvalPolicyFromEnv(env: Record<string, string | undefined> = process.env): Record<PairCategory, ApprovalMode> {
  const policy = { ...V1_APPROVAL_POLICY };
  const raw = env.PAIRFI_AGENT_APPROVAL_POLICY?.trim();
  if (!raw) return policy;
  for (const part of raw.split(",")) {
    const [key, value] = part.split("=").map((item) => item.trim());
    if ((key === "stock_related" || key === "other") && (value === "HUMAN_REVIEW" || value === "AUTO_APPROVE")) policy[key] = value;
  }
  return policy;
}

export async function listSuggestions(input: { creator?: string | null; limit?: number; now?: Date } = {}): Promise<ScoutFeed> {
  const now = input.now ?? new Date();
  const externalProvider = createExternalStockTrendProvider();
  try {
    const [pairRows, quoteRows] = await Promise.all([
      prisma.pair.findMany({
        where: { hidden: false },
        include: { base: true, quote: true },
        orderBy: { volume24hUsd: "desc" },
        take: 200,
      }),
      prisma.asset.findMany({ where: { status: "ACTIVE" }, take: 50 }),
    ]);
    const pairs = pairRows.map(toSignal);
    const quotes: QuoteCandidate[] = quoteRows.map((quote) => ({
      address: quote.address,
      symbol: quote.symbol,
      status: quote.status,
      oracleStatus: quote.oracleStatus,
      type: quote.type,
    }));
    const trends = await externalProvider.load({ symbols: [...new Set(pairs.map((pair) => pair.baseSymbol).filter(Boolean))] });
    const generated = generatePairScoutSuggestions({ now, pairs, quotes, trends, limit: 12 });
    await persistSuggestions(generated.suggestions);
    const freshIds = new Set(generated.suggestions.map((item) => item.id));
    const open = await prisma.agentSuggestion.findMany({
      where: { agentType: "PAIR_SCOUT", status: { in: ["SUGGESTED", "NOT_ELIGIBLE"] } },
      select: { id: true },
    });
    const staleIds = open.map((row) => row.id).filter((id) => !freshIds.has(id));
    if (staleIds.length) {
      await prisma.agentSuggestion.updateMany({ where: { id: { in: staleIds } }, data: { status: "EXPIRED" } });
    }
    const creator = normalizeAgentAddress(input.creator);
    const stored = await prisma.agentSuggestion.findMany({
      where: creator ? { creator } : undefined,
      orderBy: { score: "desc" },
      take: input.limit ?? 12,
    });
    return {
      available: true,
      reason: null,
      notes: generated.notes,
      external: trends,
      suggestions: stored.map((row) => withSuggestionExpiry(toSuggestion(row), now)),
    };
  } catch (err) {
    if (!isStorageOrIndexerFailure(err)) throw err;
    return {
      available: false,
      reason: "PairFi native indexer is unavailable.",
      notes: [],
      external: { available: false, provider: externalProvider.id, reason: "External trend lookup was not run because native indexer data is unavailable." },
      suggestions: [],
    };
  }
}

export async function getSuggestion(id: string, now = new Date()): Promise<AgentSuggestion | null> {
  const row = await prisma.agentSuggestion.findUnique({ where: { id } });
  if (!row) return null;
  const suggestion = withSuggestionExpiry(toSuggestion(row), now);
  if (suggestion.status === "EXPIRED" && row.status !== "EXPIRED") {
    await prisma.agentSuggestion.update({ where: { id }, data: { status: "EXPIRED" } });
  }
  return suggestion;
}

export async function reviewSuggestion(id: string, caller: string | null, now = new Date()): Promise<ProposalView> {
  const suggestion = await getSuggestion(id, now);
  if (!suggestion) throw new AgentFlowError("Suggestion not found.", 404);
  if (suggestion.status === "EXPIRED") throw new AgentFlowError("Proposal expired.", 409);
  return createProposal({
    suggestionId: suggestion.id,
    sourceAgent: "PAIR_SCOUT",
    sourceSignals: suggestion.signalData,
    baseToken: suggestion.baseToken,
    baseSymbol: suggestion.baseSymbol,
    quoteAsset: suggestion.quoteAsset,
    quoteSymbol: suggestion.quoteSymbol,
    category: suggestion.category,
    caller,
    now,
    expiresAt: new Date(suggestion.expiresAt),
  });
}

export async function startPairBuilder(input: { baseToken: string; quoteAsset: string; caller: string | null; suggestionId?: string | null; now?: Date }): Promise<ProposalView> {
  const baseToken = normalizeAgentAddress(input.baseToken);
  const quoteAsset = normalizeAgentAddress(input.quoteAsset);
  if (!baseToken || !quoteAsset) throw new AgentFlowError("Base token and quote asset must be addresses.", 400);
  const now = input.now ?? new Date();
  const suggestion = input.suggestionId ? await getSuggestion(input.suggestionId, now) : null;
  return createProposal({
    suggestionId: suggestion?.id ?? null,
    sourceAgent: suggestion ? "PAIR_SCOUT" : "PAIR_BUILDER",
    sourceSignals: suggestion?.signalData ?? { manual: true },
    baseToken,
    baseSymbol: suggestion?.baseSymbol ?? "TOKEN",
    quoteAsset,
    quoteSymbol: suggestion?.quoteSymbol ?? "QUOTE",
    category: suggestion?.category ?? "other",
    caller: input.caller,
    now,
    expiresAt: suggestion ? new Date(suggestion.expiresAt) : new Date(now.getTime() + 24 * 60 * 60 * 1000),
  });
}

export async function getPairBuilder(id: string, caller: string | null, now = new Date()): Promise<ProposalView | null> {
  const row = await prisma.agentPairProposal.findUnique({ where: { id }, include: { suggestion: true } });
  if (!row) return null;
  if (row.expiresAt.getTime() <= now.getTime() && row.status !== "CREATED" && row.status !== "REJECTED") {
    await prisma.agentPairProposal.update({ where: { id }, data: { status: "EXPIRED" } });
    row.status = "EXPIRED";
  }
  const read = await hydrate(row.baseToken, row.quoteAsset, caller);
  const report = evaluatePreflight(read.snapshot);
  const observed = await observeCreatedPair(row.id, row.baseToken, row.quoteAsset, row.createdAt, row.suggestionId);
  const storedStatus = observed ? "CREATED" : (row.status as ProposalStatus);
  return presentProposal(row, storedStatus, report, read, observed);
}

export async function reviewProposal(id: string, action: "approve" | "reject", adminWallet: string, reason?: string): Promise<ProposalView> {
  const row = await prisma.agentPairProposal.findUnique({ where: { id }, include: { suggestion: true } });
  if (!row) throw new AgentFlowError("Proposal not found.", 404);
  const read = await hydrate(row.baseToken, row.quoteAsset, adminWallet);
  const report = evaluatePreflight(read.snapshot);
  let next: ProposalStatus;
  try {
    next = decideAdminReview({ current: row.status as ProposalStatus, eligible: report.eligible, action });
  } catch (err) {
    throw new AgentFlowError(err instanceof Error ? err.message : "Proposal cannot be reviewed.", 409);
  }
  const updated = await prisma.agentPairProposal.update({
    where: { id },
    data: {
      status: next,
      eligibility: report as unknown as Prisma.InputJsonValue,
      approvedBy: action === "approve" ? adminWallet.toLowerCase() : row.approvedBy,
      rejectedBy: action === "reject" ? adminWallet.toLowerCase() : row.rejectedBy,
      rejectionReason: action === "reject" ? reason?.slice(0, 280) ?? "Rejected by PairFi admin." : row.rejectionReason,
    },
    include: { suggestion: true },
  });
  if (updated.suggestionId) {
    await prisma.agentSuggestion.update({
      where: { id: updated.suggestionId },
      data: { status: next === "REJECTED" ? "REJECTED" : "AWAITING_CREATOR" },
    });
  }
  return presentProposal(updated, next, report, read, null);
}

async function createProposal(input: {
  suggestionId: string | null;
  sourceAgent: AgentKind;
  sourceSignals: unknown;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  category: PairCategory;
  caller: string | null;
  now: Date;
  expiresAt: Date;
}): Promise<ProposalView> {
  const read = await hydrate(input.baseToken, input.quoteAsset, input.caller);
  const category = categoryFromType(read.assetType) ?? input.category;
  const report = evaluatePreflight(read.snapshot);
  const expired = input.expiresAt.getTime() <= input.now.getTime();
  const decision = decideApproval({ eligible: report.eligible, category, policy: approvalPolicyFromEnv(), expired });
  const row = await prisma.agentPairProposal.create({
    data: {
      id: randomUUID(),
      suggestionId: input.suggestionId,
      sourceAgent: input.sourceAgent,
      sourceSignals: input.sourceSignals as Prisma.InputJsonValue,
      baseToken: input.baseToken,
      baseSymbol: read.baseSymbol ?? input.baseSymbol,
      quoteAsset: input.quoteAsset,
      quoteSymbol: read.quoteSymbol ?? input.quoteSymbol,
      category,
      status: decision.status === "READY_TO_CREATE" ? "AWAITING_CREATOR" : decision.status,
      approvalPolicy: decision.approvalPolicy,
      eligibility: report as unknown as Prisma.InputJsonValue,
      expiresAt: input.expiresAt,
    },
    include: { suggestion: true },
  });
  if (input.suggestionId) {
    await prisma.agentSuggestion.update({
      where: { id: input.suggestionId },
      data: { status: suggestionStatusFor(decision.status, report.eligible) },
    });
  }
  return presentProposal(row, decision.status, report, read, null);
}

async function hydrate(baseToken: string, quoteAsset: string, caller: string | null) {
  const read = await readChainSnapshot({
    baseToken,
    quoteAsset,
    caller: normalizeAgentAddress(caller),
    expectedChainId: activeChain.id,
  });
  try {
    const token = await prisma.token.findFirst({ where: { address: { equals: baseToken, mode: "insensitive" } } });
    read.snapshot.indexedToken = Boolean(token);
    if (!read.baseSymbol && token) read.baseSymbol = token.symbol;
    if (!read.creator && token) read.creator = token.creator.toLowerCase();
  } catch {
    read.snapshot.indexedToken = null;
  }
  return read;
}

function presentProposal(
  row: {
    id: string;
    suggestionId: string | null;
    sourceAgent: AgentKind | string;
    sourceSignals: unknown;
    baseToken: string;
    baseSymbol: string;
    quoteAsset: string;
    quoteSymbol: string;
    category: string;
    status: string;
    approvalPolicy: string;
    approvedBy: string | null;
    rejectedBy: string | null;
    rejectionReason: string | null;
    createdAt: Date;
    expiresAt: Date;
    executedTxHash: string | null;
    executedPairId: string | null;
    suggestion?: { creator: string } | null;
  },
  storedStatus: ProposalStatus,
  report: PreflightReport,
  read: { snapshot: ChainSnapshot; creator: string | null },
  observed: { pairId: string; txHash: string } | null,
): ProposalView {
  const status = displayProposalStatus(storedStatus, report.eligible, Boolean(observed));
  const prepared = pairFiSecondaryPairStrategy.prepare({
    baseToken: row.baseToken,
    quoteAsset: row.quoteAsset,
    seedAmount: read.snapshot.minSeed,
    eligible: status === "READY_TO_CREATE",
  });
  return {
    id: row.id,
    suggestionId: row.suggestionId,
    sourceAgent: row.sourceAgent as AgentKind,
    sourceSignals: row.sourceSignals,
    baseToken: row.baseToken,
    baseSymbol: row.baseSymbol,
    quoteAsset: row.quoteAsset,
    quoteSymbol: row.quoteSymbol,
    category: row.category === "stock_related" ? "stock_related" : "other",
    status,
    storedStatus,
    approvalPolicy: row.approvalPolicy === "AUTO_APPROVE" ? "AUTO_APPROVE" : "HUMAN_REVIEW",
    approvedBy: row.approvedBy,
    rejectedBy: row.rejectedBy,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    executedTxHash: observed?.txHash ?? row.executedTxHash,
    executedPairId: observed?.pairId ?? row.executedPairId,
    creator: read.creator ?? row.suggestion?.creator ?? null,
    report,
    prepared,
    secondaryPairHref:
      status === "READY_TO_CREATE"
        ? secondaryPairPath({ baseToken: row.baseToken, quoteAsset: row.quoteAsset, proposalId: row.id })
        : null,
    label: status === "CREATED" ? "Created from PairFi AI suggestion" : row.sourceAgent === "PAIR_SCOUT" ? "Suggested by PairFi AI" : null,
  };
}

async function observeCreatedPair(proposalId: string, baseToken: string, quoteAsset: string, createdAt: Date, suggestionId: string | null) {
  const pair = await prisma.pair.findFirst({
    where: {
      baseToken: { equals: baseToken, mode: "insensitive" },
      quoteAsset: { equals: quoteAsset, mode: "insensitive" },
      createdAt: { gte: createdAt },
    },
    select: { pairId: true, txHash: true },
  });
  if (!pair) return null;
  await prisma.agentPairProposal.update({
    where: { id: proposalId },
    data: { status: "CREATED", executedPairId: pair.pairId, executedTxHash: pair.txHash },
  });
  if (suggestionId) await prisma.agentSuggestion.update({ where: { id: suggestionId }, data: { status: "CREATED", pairId: pair.pairId } });
  return pair;
}

async function persistSuggestions(suggestions: AgentSuggestion[]) {
  for (const draft of suggestions) {
    const existing = await prisma.agentSuggestion.findUnique({ where: { id: draft.id } });
    const data = {
      agentType: draft.agentType,
      baseToken: draft.baseToken,
      baseSymbol: draft.baseSymbol,
      quoteAsset: draft.quoteAsset,
      quoteSymbol: draft.quoteSymbol,
      category: draft.category,
      score: draft.score,
      confidence: draft.confidence,
      confidenceLabel: draft.confidenceLabel,
      rationale: draft.rationale as Prisma.InputJsonValue,
      signalData: draft.signalData as Prisma.InputJsonValue,
      eligibility: draft.eligibility,
      eligibilityReason: draft.eligibilityReason,
      creator: draft.creator,
      pairId: draft.pairId,
      expiresAt: new Date(draft.expiresAt),
    };
    if (!existing) {
      await prisma.agentSuggestion.create({ data: { ...data, id: draft.id, status: draft.status, createdAt: new Date(draft.createdAt) } });
      continue;
    }
    await prisma.agentSuggestion.update({
      where: { id: draft.id },
      data: STICKY.has(existing.status as SuggestionStatus) ? data : { ...data, status: draft.status },
    });
  }
}

function suggestionStatusFor(status: ProposalStatus, eligible: boolean): SuggestionStatus {
  if (status === "EXPIRED") return "EXPIRED";
  if (!eligible || status === "ELIGIBILITY_CHECKED") return "NOT_ELIGIBLE";
  if (status === "AWAITING_CREATOR" || status === "READY_TO_CREATE") return "AWAITING_CREATOR";
  if (status === "REJECTED") return "REJECTED";
  return "REVIEWING";
}

function categoryFromType(type: string | null): PairCategory | null {
  if (!type) return null;
  return STOCK_TYPES.has(type) ? "stock_related" : "other";
}

function toSignal(pair: {
  pairId: string;
  baseToken: string;
  quoteAsset: string;
  status: string;
  isPrimary: boolean;
  volume24hUsd: { toFixed(): string };
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  priceUsd: { toFixed(): string };
  launchPriceUsd: { toFixed(): string } | null;
  lastTradeAt: Date | null;
  creator: string;
  base: { symbol: string; creator: string };
  quote: { symbol: string };
}): NativePairSignal {
  return {
    pairId: pair.pairId,
    baseToken: pair.baseToken,
    baseSymbol: pair.base.symbol,
    quoteAsset: pair.quoteAsset,
    quoteSymbol: pair.quote.symbol,
    status: pair.status,
    isPrimary: pair.isPrimary,
    volume24hUsd: pair.volume24hUsd.toFixed(),
    tradeCount: pair.tradeCount,
    buyCount: pair.buyCount,
    sellCount: pair.sellCount,
    priceUsd: pair.priceUsd.toFixed(),
    launchPriceUsd: pair.launchPriceUsd?.toFixed() ?? null,
    lastTradeAt: pair.lastTradeAt?.toISOString() ?? null,
    creator: pair.base.creator,
  };
}

function toSuggestion(row: {
  id: string;
  agentType: string;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  category: string;
  score: number;
  confidence: number;
  confidenceLabel: string;
  rationale: unknown;
  signalData: unknown;
  status: string;
  eligibility: string;
  eligibilityReason: string | null;
  creator: string;
  pairId: string | null;
  createdAt: Date;
  expiresAt: Date;
}): AgentSuggestion {
  return {
    id: row.id,
    agentType: row.agentType as AgentSuggestion["agentType"],
    baseToken: row.baseToken,
    baseSymbol: row.baseSymbol,
    quoteAsset: row.quoteAsset,
    quoteSymbol: row.quoteSymbol,
    category: row.category === "stock_related" ? "stock_related" : "other",
    score: row.score,
    confidence: row.confidence,
    confidenceLabel: row.confidenceLabel === "high" || row.confidenceLabel === "medium" ? row.confidenceLabel : "low",
    rationale: Array.isArray(row.rationale) ? row.rationale.filter((item): item is string => typeof item === "string") : [],
    signalData: row.signalData && typeof row.signalData === "object" && !Array.isArray(row.signalData) ? (row.signalData as Record<string, unknown>) : {},
    status: row.status as SuggestionStatus,
    eligibility: row.eligibility === "Eligible now" ? "Eligible now" : "Not eligible yet",
    eligibilityReason: row.eligibilityReason,
    creator: row.creator,
    pairId: row.pairId,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

function isStorageOrIndexerFailure(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) return true;
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  return err instanceof Error && /connect|timeout|ECONN|ENOTFOUND|unavailable/i.test(err.message);
}

export class AgentFlowError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
