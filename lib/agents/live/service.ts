import { isSelfPair } from "@/lib/agents/asset-identity";
import { withAgentsTransaction } from "@/lib/agents/db";
import { strategyRunAttempt } from "@/lib/agents/runtime/attempt-context";
import { agentRequestIdentity } from "@/lib/agents/live/identity-context";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import { agentsDatabase, type AgentsDatabase } from "@/lib/agents/db";
import { activeChain } from "@/lib/chain/config";
import { decideApproval, displayProposalStatus, V1_APPROVAL_POLICY, type ApprovalMode } from "@/lib/agents/live/builder/approval";
import { readChainSnapshot, type ChainRead } from "@/lib/agents/live/builder/chain-reader";
import { evaluatePreflight, type ChainSnapshot, type PreflightReport } from "@/lib/agents/live/builder/preflight";
import { secondaryPairPath } from "@/lib/agents/live/builder/handoff";
import { pairFiSecondaryPairStrategy, type PreparedCreation } from "@/lib/agents/live/builder/strategy";
import { loadNativeCatalog, type NativeMarketFact } from "@/lib/agents/live/native-catalog";
import { generatePairScoutSuggestions } from "@/lib/agents/live/scout/generate";
import type { QuoteCandidate } from "@/lib/agents/live/scout/signals";
import { createExternalStockTrendProvider } from "@/lib/agents/live/trends/external-stock";
import type { TrendResult } from "@/lib/agents/live/trends/provider";
import {
  isSuggestedAction,
  isSuggestionSubject,
  normalizeAgentAddress,
  unreadPairSymbol,
  withSuggestionExpiry,
  type AgentKind,
  type AgentSuggestion,
  type PairCategory,
  type ProposalStatus,
  type SuggestionStatus,
} from "@/lib/agents/live/types";

const STOCK_TYPES = new Set(["STOCK_TOKEN", "ETF", "RWA"]);
const STICKY = new Set<SuggestionStatus>(["REVIEWING", "APPROVED", "REJECTED", "AWAITING_CREATOR", "CREATED"]);

let chainOverride: ((input: { baseToken: string; quoteAsset: string; caller: string | null; expectedChainId: number }) => Promise<ChainRead>) | null = null;
let previewHostOverride: string | null = null;
export const agentsPreviewHost = new AsyncLocalStorage<string>();

export function setAgentsChainReaderForTests(reader: typeof chainOverride) {
  if (process.env.NODE_ENV === "production") throw new Error("Agents chain test override is refused in production.");
  chainOverride = reader;
}

export function setAgentsPreviewHostForTests(host: string | null) {
  if (process.env.NODE_ENV === "production") throw new Error("Agents preview-host test override is refused in production.");
  previewHostOverride = host;
}

function storageUnavailable(err: unknown): boolean {
  return err instanceof Error && /AGENTS_DATABASE_URL|Hosted Preview cannot open/i.test(err.message);
}

function database(): AgentsDatabase {
  try {
    return agentsDatabase();
  } catch (err) {
    if (storageUnavailable(err)) throw new AgentFlowError("Agents storage is not configured.", 503);
    throw err;
  }
}

async function agentsTransaction<T>(fn: (db: AgentsDatabase) => Promise<T>): Promise<T> {
  try {
    return await withAgentsTransaction(fn);
  } catch (err) {
    if (storageUnavailable(err)) throw new AgentFlowError("Agents storage is not configured.", 503);
    throw err;
  }
}

function previewHost(): string {
  return agentsPreviewHost.getStore() ?? previewHostOverride ?? "pairfi-git-integration-pairfi-v1-agents-me-deb8.vercel.app";
}

export { unreadPairSymbol } from "@/lib/agents/live/types";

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
  label: "Suggested by DEXOMO AI" | "Created from DEXOMO AI suggestion" | null;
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
    const catalog = await loadNativeCatalog(previewHost());
    if (!catalog.available) {
      return {
        available: false,
        reason: catalog.reason ?? "DEXOMO native API is unavailable.",
        notes: [],
        external: { available: false, provider: externalProvider.id, reason: "External trend lookup was not run because native market data is unavailable." },
        suggestions: [],
      };
    }
    const pairs = catalog.pairs;
    const quotes: QuoteCandidate[] = catalog.quotes;
    const trends = await externalProvider.load({ symbols: [...new Set(pairs.map((pair) => pair.baseSymbol).filter(Boolean))] });
    const generated = generatePairScoutSuggestions({ now, pairs, quotes, trends, limit: 12 });
    try {
      await persistSuggestions(generated.suggestions);
      const freshIds = new Set(generated.suggestions.map((item) => item.id));
      const open = await database().agentSuggestion.findMany({
        where: { definitionId: null, agentType: "PAIR_SCOUT", status: { in: ["SUGGESTED", "NOT_ELIGIBLE"] } },
        select: { id: true },
      });
      const staleIds = open.map((row) => row.id).filter((id) => !freshIds.has(id));
      if (staleIds.length) {
        await database().agentSuggestion.updateMany({ where: { id: { in: staleIds } }, data: { status: "EXPIRED" } });
      }
      const creator = normalizeAgentAddress(input.creator);
      const stored = await database().agentSuggestion.findMany({
        where: { definitionId: null, ...(creator ? { creator } : {}) },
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
      if (err instanceof AgentFlowError && err.status === 503) {
        return {
          available: false,
          reason: err.message,
          notes: [],
          external: { available: false, provider: externalProvider.id, reason: "External trend lookup was not run because agents storage is unavailable." },
          suggestions: [],
        };
      }
      if (!isStorageOrIndexerFailure(err)) throw err;
      return {
        available: false,
        reason: "Agents storage is unavailable.",
        notes: [],
        external: { available: false, provider: externalProvider.id, reason: "External trend lookup was not run because agents storage is unavailable." },
        suggestions: [],
      };
    }
  } catch (err) {
    if (!isStorageOrIndexerFailure(err)) throw err;
    return {
      available: false,
      reason: "DEXOMO native indexer is unavailable.",
      notes: [],
      external: { available: false, provider: externalProvider.id, reason: "External trend lookup was not run because native indexer data is unavailable." },
      suggestions: [],
    };
  }
}

export async function getSuggestion(id: string, now = new Date()): Promise<AgentSuggestion | null> {
  const row = await database().agentSuggestion.findUnique({ where: { id } });
  if (!row) return null;
  if (row.definitionId) {
    const ownerId = agentRequestIdentity.getStore();
    if (!ownerId || !await database().agentDefinition.findFirst({ where: { id: row.definitionId, ownerId } })) return null;
  }
  const suggestion = withSuggestionExpiry(toSuggestion(row), now);
  if (suggestion.status === "EXPIRED" && row.status !== "EXPIRED") {
    await database().agentSuggestion.update({ where: { id }, data: { status: "EXPIRED" } });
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
    baseSymbol: unreadPairSymbol(suggestion.baseSymbol),
    quoteAsset: suggestion.quoteAsset,
    quoteSymbol: unreadPairSymbol(suggestion.quoteSymbol),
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
  if (isSelfPair({ baseToken, quoteAsset })) throw new AgentFlowError("Pair proposals require two different assets.", 400);
  const now = input.now ?? new Date();
  const suggestion = input.suggestionId ? await getSuggestion(input.suggestionId, now) : null;
  if (input.suggestionId && !suggestion) throw new AgentFlowError("Suggestion not found.", 404);
  return createProposal({
    suggestionId: suggestion?.id ?? null,
    sourceAgent: suggestion ? "PAIR_SCOUT" : "PAIR_BUILDER",
    sourceSignals: suggestion?.signalData ?? { manual: true },
    baseToken,
    baseSymbol: unreadPairSymbol(suggestion?.baseSymbol),
    quoteAsset,
    quoteSymbol: unreadPairSymbol(suggestion?.quoteSymbol),
    category: suggestion?.category ?? "other",
    caller: input.caller,
    now,
    expiresAt: suggestion ? new Date(suggestion.expiresAt) : new Date(now.getTime() + 24 * 60 * 60 * 1000),
  });
}

export async function getPairBuilder(id: string, caller: string | null, now = new Date()): Promise<ProposalView | null> {
  const row = await database().agentPairProposal.findUnique({ where: { id }, include: { suggestion: true } });
  if (!row) return null;
  if (row.suggestion?.definitionId && !await getSuggestion(row.suggestion.id, now)) return null;
  if (row.expiresAt.getTime() <= now.getTime() && row.status !== "CREATED" && row.status !== "REJECTED") {
    await database().agentPairProposal.update({ where: { id }, data: { status: "EXPIRED" } });
    row.status = "EXPIRED";
  }
  const read = await hydrate(row.baseToken, row.quoteAsset, caller);
  const report = evaluatePreflight(read.snapshot);
  const observed = await observeCreatedPair(row.id, row.baseToken, row.quoteAsset, row.createdAt, row.suggestionId);
  const storedStatus = observed ? "CREATED" : (row.status as ProposalStatus);
  return presentProposal(row, storedStatus, report, read, observed);
}

/**
 * Retired unversioned decision path. Human decisions go through lib/agents/live/review (revisioned CAS,
 * live reviewer authority, audit and outbox). This refuses so no caller can bypass that contract.
 */
export async function reviewProposal(_id: string, _action: "approve" | "reject", _adminWallet: string, _reason?: string): Promise<ProposalView> {
  void _id; void _action; void _adminWallet; void _reason;
  throw new AgentFlowError("Use the Agents review decision service with revision, expectedVersion and idempotencyKey.", 428);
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
  if (isSelfPair(input)) throw new AgentFlowError("Pair proposals require two different assets.", 400);
  const proposalId = input.suggestionId ? `suggestion:${input.suggestionId}` : randomUUID();
  if (input.suggestionId) {
    const existing = await database().agentPairProposal.findUnique({ where: { id: proposalId } });
    if (existing) return (await getPairBuilder(existing.id, input.caller, input.now))!;
  }
  const read = await hydrate(input.baseToken, input.quoteAsset, input.caller);
  const category = categoryFromType(read.assetType) ?? input.category;
  const report = evaluatePreflight(read.snapshot);
  const expired = input.expiresAt.getTime() <= input.now.getTime();
  const decision = decideApproval({ eligible: report.eligible, category, policy: approvalPolicyFromEnv(), expired });
  const row = await agentsTransaction(async (db) => {
    const attempt = strategyRunAttempt.getStore();
    if (attempt) {
      await db.agentDefinition.update({ where: { id: attempt.agentId }, data: { updatedAt: input.now } });
      const current = await db.agentRun.findUnique({ where: { id: attempt.id } });
      if (!current || current.status !== "RUNNING" || current.attempt !== attempt.attempt) throw new AgentFlowError("Run lease lost.", 409);
    }
    const inserted = await db.agentPairProposal.createMany({ skipDuplicates: true,
    data: {
      id: proposalId,
      suggestionId: input.suggestionId,
      sourceAgent: input.sourceAgent,
      sourceSignals: input.sourceSignals as Prisma.InputJsonValue,
      baseToken: input.baseToken,
      baseSymbol: unreadPairSymbol(read.baseSymbol ?? input.baseSymbol),
      quoteAsset: input.quoteAsset,
      quoteSymbol: unreadPairSymbol(read.quoteSymbol ?? input.quoteSymbol),
      category,
      status: decision.status === "READY_TO_CREATE" ? "AWAITING_CREATOR" : decision.status,
      approvalPolicy: decision.approvalPolicy,
      eligibility: report as unknown as Prisma.InputJsonValue,
      expiresAt: input.expiresAt,
    },
  });
  if (inserted.count && input.suggestionId) {
    await db.agentSuggestion.update({
      where: { id: input.suggestionId },
      data: { status: suggestionStatusFor(decision.status, report.eligible) },
    });
  }
    return db.agentPairProposal.findUniqueOrThrow({ where: { id: proposalId }, include: { suggestion: true } });
  });
  return presentProposal(row, row.status as ProposalStatus, report, read, null);
}

async function hydrate(baseToken: string, quoteAsset: string, caller: string | null) {
  const read = chainOverride
    ? await chainOverride({ baseToken, quoteAsset, caller: normalizeAgentAddress(caller), expectedChainId: activeChain.id })
    : await readChainSnapshot({
        baseToken,
        quoteAsset,
        caller: normalizeAgentAddress(caller),
        expectedChainId: activeChain.id,
      });
  try {
    const catalog = await loadNativeCatalog(previewHost());
    const token = catalog.pairs.find((pair) => pair.baseToken.toLowerCase() === baseToken.toLowerCase());
    read.snapshot.indexedToken = catalog.available ? Boolean(token) : null;
    if (!read.baseSymbol && token) read.baseSymbol = token.baseSymbol;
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
    baseSymbol: unreadPairSymbol(row.baseSymbol),
    quoteAsset: row.quoteAsset,
    quoteSymbol: unreadPairSymbol(row.quoteSymbol),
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
    label: status === "CREATED" ? "Created from DEXOMO AI suggestion" : row.sourceAgent === "PAIR_SCOUT" ? "Suggested by DEXOMO AI" : null,
  };
}

async function observeCreatedPair(proposalId: string, baseToken: string, quoteAsset: string, createdAt: Date, suggestionId: string | null) {
  const catalog = await loadNativeCatalog(previewHost());
  if (!catalog.available) return null;
  const pair = catalog.pairs.find((item) => createdAfter(item, baseToken, quoteAsset, createdAt));
  if (!pair) return null;
  await database().agentPairProposal.update({
    where: { id: proposalId },
    data: { status: "CREATED", executedPairId: pair.pairId, executedTxHash: pair.txHash },
  });
  if (suggestionId) await database().agentSuggestion.update({ where: { id: suggestionId }, data: { status: "CREATED", pairId: pair.pairId } });
  return { pairId: pair.pairId, txHash: pair.txHash ?? "" };
}

function createdAfter(pair: NativeMarketFact, baseToken: string, quoteAsset: string, createdAt: Date) {
  if (pair.baseToken.toLowerCase() !== baseToken.toLowerCase() || pair.quoteAsset.toLowerCase() !== quoteAsset.toLowerCase()) return false;
  if (!pair.createdAt) return false;
  return new Date(pair.createdAt).getTime() >= createdAt.getTime();
}

async function persistSuggestions(suggestions: AgentSuggestion[]) {
  for (const draft of suggestions) {
    if (isSelfPair(draft)) throw new AgentFlowError("Pair proposals require two different assets.", 400);
    const existing = await database().agentSuggestion.findUnique({ where: { id: draft.id } });
    const data = {
      agentType: draft.agentType,
      baseToken: draft.baseToken,
      baseSymbol: unreadPairSymbol(draft.baseSymbol),
      quoteAsset: draft.quoteAsset,
      quoteSymbol: unreadPairSymbol(draft.quoteSymbol),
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
      await database().agentSuggestion.create({ data: { ...data, id: draft.id, status: draft.status, createdAt: new Date(draft.createdAt) } });
      continue;
    }
    await database().agentSuggestion.update({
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
  subjectKind?: string;
  subjectRef?: string;
  suggestedAction?: string;
  definitionId?: string | null;
  runId?: string | null;
}): AgentSuggestion {
  return {
    id: row.id,
    agentType: row.agentType as AgentSuggestion["agentType"],
    baseToken: row.baseToken,
    baseSymbol: unreadPairSymbol(row.baseSymbol),
    quoteAsset: row.quoteAsset,
    quoteSymbol: unreadPairSymbol(row.quoteSymbol),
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
    subjectKind: isSuggestionSubject(row.subjectKind) ? row.subjectKind : undefined,
    subjectRef: row.subjectRef || undefined,
    suggestedAction: isSuggestedAction(row.suggestedAction) ? row.suggestedAction : undefined,
    definitionId: row.definitionId,
    runId: row.runId,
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
