import { agentsDatabase, type AgentsDatabase } from "@/lib/agents/db";
import { isAgentOwnerId } from "@/lib/agents/definitions/owner-id";
import type { RunStatus } from "@/lib/agents/definitions/types";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import { unreadPairSymbol } from "@/lib/agents/live/types";
import { DISCOVERY_CHAIN_ID, marketHrefFromIdentity, parseMarketKey } from "@/lib/terminal/market-ref";

const RESULT_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const MARKET_ID = /^[A-Za-z0-9_-]{1,80}$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const READ_WINDOW = 200;

export const RESULT_JOURNEY_STATUSES = ["pending", "empty", "error", "completed"] as const;
export type ResultJourneyStatus = (typeof RESULT_JOURNEY_STATUSES)[number];
export type ResultSelection = "none" | "selected" | "unavailable";

export type ResultHandoff = {
  dyorHref: string | null;
  pairBuilderHref: string | null;
  marketHref: string | null;
};

export type PrivateSignalView = {
  id: string;
  runId: string;
  agentId: string;
  type: string;
  title: string;
  explanation: string | null;
  evidence: Record<string, unknown>;
  evidenceLabel: string;
  createdAt: string;
  createdAtLabel: string;
  available: boolean;
};

export type PrivateExplanationView = {
  id: string;
  runId: string | null;
  agentId: string;
  text: string;
  createdAt: string;
  createdAtLabel: string;
};

export type PrivateSuggestionView = ResultHandoff & {
  id: string;
  runId: string | null;
  agentId: string;
  title: string;
  explanation: string;
  status: string;
  evidence: Record<string, unknown>;
  evidenceLabel: string;
  createdAt: string;
  createdAtLabel: string;
  resultHref: string;
};

export type PrivateProposalView = ResultHandoff & {
  id: string;
  runId: string | null;
  agentId: string;
  suggestionId: string | null;
  title: string;
  status: string;
  evidence: Record<string, unknown>;
  evidenceLabel: string;
  createdAt: string;
  createdAtLabel: string;
  resultHref: string;
};

export type PrivateResultsPage = {
  status: ResultJourneyStatus;
  agentId: string;
  runId: string | null;
  runStatus: RunStatus | null;
  errorSummary: string | null;
  selection: ResultSelection;
  selectedSuggestion: PrivateSuggestionView | null;
  selectedProposal: PrivateProposalView | null;
  signals: PrivateSignalView[];
  explanations: PrivateExplanationView[];
  suggestions: PrivateSuggestionView[];
  proposals: PrivateProposalView[];
  nextCursor: string | null;
  totals: { signals: number; suggestions: number; proposals: number };
  latestSuggestionTitle: string | null;
};

export type PrivateResultsQuery = {
  ownerId: string;
  agentId: string;
  suggestionId?: string | null;
  suggestionRequested?: boolean;
  cursor?: string | null;
  limit?: number;
};

export interface PrivateResultsReader {
  read(input: PrivateResultsQuery): Promise<PrivateResultsPage | null>;
}

type OwnedAgent = { id: string; ownerId: string };

type StoredRun = {
  id: string;
  agentId: string;
  status: RunStatus;
  startedAt: string;
  errorSummary: string | null;
  proposalIds: string[];
};

type StoredSignal = {
  id: string;
  runId: string;
  agentId: string;
  type: string;
  value: number | null;
  normalizedScore: number;
  weight: number;
  available: boolean;
  evidence: Record<string, unknown>;
  createdAt: string;
  source: string;
  subjectRef: string;
};

type StoredSuggestion = {
  id: string;
  agentId: string;
  runId: string | null;
  title: string;
  rationale: string[];
  status: string;
  evidence: Record<string, unknown>;
  createdAt: string;
  baseToken: string;
  quoteAsset: string;
  pairId: string | null;
};

type StoredProposal = {
  id: string;
  agentId: string;
  runId: string | null;
  suggestionId: string | null;
  title: string;
  status: string;
  evidence: Record<string, unknown>;
  createdAt: string;
  baseToken: string;
  quoteAsset: string;
  pairId: string | null;
};

export interface DurableRelatedSource {
  getOwnedAgent(ownerId: string, agentId: string): Promise<OwnedAgent | null>;
  listRuns(agentId: string): Promise<StoredRun[]>;
  listSignals(agentId: string): Promise<StoredSignal[]>;
  listSuggestions(agentId: string): Promise<StoredSuggestion[]>;
  listProposals(agentId: string): Promise<StoredProposal[]>;
  findSuggestion(agentId: string, id: string): Promise<StoredSuggestion | null>;
  findProposal(agentId: string, id: string): Promise<StoredProposal | null>;
}

type SectionCursor = { at: string; id: string };
type PageCursor = { signals?: SectionCursor; suggestions?: SectionCursor; proposals?: SectionCursor };

/** Suggestion and proposal ids that can be selected. Anything else is refused before a lookup. */
export function parseResultId(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !RESULT_ID.test(trimmed)) return null;
  return trimmed;
}

export function evidenceLabel(evidence: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(evidence)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      parts.push(`${key}: ${value}`);
    }
  }
  return parts.slice(0, 6).join("; ") || "Evidence recorded";
}

/**
 * Resolve market / DYOR / Pair Builder handoff links for a private result.
 *
 * Discovery markets (pairId or evidence `marketKey` shaped `4663:venue:poolId`) always receive
 * `/discovery/markets/{chainId}/{venueId}/{poolId}` — never `/pairs/:id` or `/tokens/:address`.
 * Native pair ids keep `/pairs/:id`. Token fallback is only used when no market identity resolves.
 */
export function resultHandoff(input: {
  id: string;
  kind: "suggestion" | "proposal";
  baseToken: string;
  quoteAsset: string;
  pairId: string | null;
  evidence?: Record<string, unknown> | null;
}): ResultHandoff {
  const base = ADDRESS.test(input.baseToken) ? input.baseToken.toLowerCase() : null;
  const quote = ADDRESS.test(input.quoteAsset) ? input.quoteAsset.toLowerCase() : null;
  const discoveryKey = discoveryMarketKeyFrom(input.pairId, input.evidence ?? null);
  const nativePairId = !discoveryKey && input.pairId && MARKET_ID.test(input.pairId) && !input.pairId.includes(":")
    ? input.pairId
    : null;
  const dyorPairId = discoveryKey ?? nativePairId;
  const params = input.kind === "proposal" ? `proposal=${encodeURIComponent(input.id)}` : `suggestion=${encodeURIComponent(input.id)}`;
  return {
    dyorHref: base ? dyorHref({ baseToken: base, quoteAsset: quote, pairId: dyorPairId }) : null,
    pairBuilderHref: `/agents/pair-builder?${params}`,
    marketHref: marketHrefFromIdentity({
      pairId: discoveryKey ?? nativePairId ?? input.pairId,
      marketKey: discoveryKey,
      baseToken: base,
    }),
  };
}

/** Prefer an explicit Discovery market key from pairId or nested suggestion evidence. */
function discoveryMarketKeyFrom(pairId: string | null, evidence: Record<string, unknown> | null): string | null {
  const fromPair = pairId ? parseMarketKey(pairId) : null;
  if (fromPair && fromPair.chainId === DISCOVERY_CHAIN_ID) return fromPair.marketKey;
  if (!evidence) return null;
  const direct = typeof evidence.marketKey === "string" ? parseMarketKey(evidence.marketKey) : null;
  if (direct && direct.chainId === DISCOVERY_CHAIN_ID) return direct.marketKey;
  const signals = evidence.signals;
  if (!Array.isArray(signals)) return null;
  for (const row of signals) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const nested = (row as Record<string, unknown>).evidence;
    if (!nested || typeof nested !== "object" || Array.isArray(nested)) continue;
    const key = (nested as Record<string, unknown>).marketKey;
    if (typeof key !== "string") continue;
    const ref = parseMarketKey(key);
    if (ref && ref.chainId === DISCOVERY_CHAIN_ID) return ref.marketKey;
  }
  return null;
}

export function classifyResultJourney(
  runs: readonly { id: string; status: RunStatus; startedAt: string; errorSummary: string | null }[],
  itemCount: number,
): Pick<PrivateResultsPage, "status" | "runId" | "runStatus" | "errorSummary"> {
  const latest = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
  if (itemCount > 0) {
    return {
      status: "completed",
      runId: latest?.id ?? null,
      runStatus: latest?.status ?? null,
      errorSummary: latest?.status === "failed" ? latest.errorSummary : null,
    };
  }
  if (!latest || latest.status === "completed") {
    return { status: "empty", runId: latest?.id ?? null, runStatus: latest?.status ?? null, errorSummary: null };
  }
  if (latest.status === "failed") {
    return { status: "error", runId: latest.id, runStatus: latest.status, errorSummary: latest.errorSummary };
  }
  return { status: "pending", runId: latest.id, runStatus: latest.status, errorSummary: null };
}

/** Owner-checked read of persisted signals, explanations, suggestions, and proposals. */
export async function readPrivateResults(source: DurableRelatedSource, input: PrivateResultsQuery): Promise<PrivateResultsPage | null> {
  if (!isAgentOwnerId(input.ownerId) || !parseResultId(input.agentId)) return null;
  let owned: OwnedAgent | null;
  try {
    owned = await source.getOwnedAgent(input.ownerId, input.agentId);
  } catch {
    return null;
  }
  if (!owned || owned.ownerId !== input.ownerId || owned.id !== input.agentId) return null;

  try {
    const [runs, signals, suggestions, proposals] = await Promise.all([
      source.listRuns(owned.id),
      source.listSignals(owned.id),
      source.listSuggestions(owned.id),
      source.listProposals(owned.id),
    ]);
    const ownedRuns = runs.filter((run) => run.agentId === owned.id);
    const ownedSignals = signals.filter((row) => row.agentId === owned.id);
    const ownedSuggestions = suggestions.filter((row) => row.agentId === owned.id);
    const ownedProposals = proposals.filter((row) => row.agentId === owned.id);
    const knownProposals = new Set(ownedProposals.map((row) => row.id));
    for (const run of ownedRuns) {
      for (const proposalId of run.proposalIds) {
        if (!parseResultId(proposalId) || knownProposals.has(proposalId)) continue;
        knownProposals.add(proposalId);
        ownedProposals.push({
          id: proposalId,
          agentId: owned.id,
          runId: run.id,
          suggestionId: null,
          title: "Recorded proposal",
          status: "RECORDED",
          evidence: {},
          createdAt: run.startedAt,
          baseToken: "",
          quoteAsset: "",
          pairId: null,
        });
      }
    }

    const limit = clampLimit(input.limit);
    const cursor = decodePageCursor(input.cursor ?? null);
    const signalPage = pageBy(ownedSignals, cursor?.signals ?? null, limit);
    const suggestionPage = pageBy(ownedSuggestions, cursor?.suggestions ?? null, limit);
    const proposalPage = pageBy(ownedProposals, cursor?.proposals ?? null, limit);
    const suggestionViews = suggestionPage.page.map((row) => toSuggestion(owned.id, row));
    const proposalViews = proposalPage.page.map((row) => toProposal(owned.id, row));
    const signalViews = signalPage.page.map((row) => toSignal(row));
    const selected = await selectOwnedResult(source, owned.id, input, ownedSuggestions, ownedProposals);
    const explanations = [
      ...signalViews.flatMap((row) => (row.explanation ? [explanation(row.id, row.runId, owned.id, row.explanation, row.createdAt)] : [])),
      ...suggestionViews.flatMap((row) => row.explanation.split("\n").filter(Boolean).map((text, index) => explanation(`${row.id}:${index}`, row.runId, owned.id, text, row.createdAt))),
    ];
    if (selected.suggestion && !suggestionViews.some((row) => row.id === selected.suggestion?.id) && selected.suggestion.explanation) {
      explanations.unshift(explanation(`${selected.suggestion.id}:selected`, selected.suggestion.runId, owned.id, selected.suggestion.explanation, selected.suggestion.createdAt));
    }
    const journey = classifyResultJourney(ownedRuns, ownedSignals.length + ownedSuggestions.length + ownedProposals.length);
    const newestSuggestion = [...ownedSuggestions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
    return {
      ...journey,
      agentId: owned.id,
      selection: selected.selection,
      selectedSuggestion: selected.suggestion,
      selectedProposal: selected.proposal,
      signals: signalViews,
      explanations: explanations.filter((row) => row.text.trim()),
      suggestions: suggestionViews,
      proposals: proposalViews,
      nextCursor: encodePageCursor({
        signals: signalPage.next,
        suggestions: suggestionPage.next,
        proposals: proposalPage.next,
      }),
      totals: { signals: ownedSignals.length, suggestions: ownedSuggestions.length, proposals: ownedProposals.length },
      latestSuggestionTitle: newestSuggestion?.title ?? null,
    };
  } catch {
    return {
      status: "error",
      agentId: owned.id,
      runId: null,
      runStatus: null,
      errorSummary: "Results could not be read.",
      selection: "none",
      selectedSuggestion: null,
      selectedProposal: null,
      signals: [],
      explanations: [],
      suggestions: [],
      proposals: [],
      nextCursor: null,
      totals: { signals: 0, suggestions: 0, proposals: 0 },
      latestSuggestionTitle: null,
    };
  }
}

export function resultsFromRuns(input: {
  agentId: string;
  runs: readonly { id: string; status: RunStatus; startedAt: string; errorSummary: string | null }[];
  discoveries: readonly { id: string; title: string; createdAt: string }[];
  suggestions: readonly { id: string; title: string; createdAt: string }[];
  proposals: readonly { id: string; title: string; createdAt: string }[];
}): PrivateResultsPage {
  const journey = classifyResultJourney(input.runs, input.discoveries.length + input.suggestions.length + input.proposals.length);
  return {
    ...journey,
    agentId: input.agentId,
    selection: "none",
    selectedSuggestion: null,
    selectedProposal: null,
    signals: input.discoveries.map((row) => ({
      id: row.id,
      runId: journey.runId ?? "",
      agentId: input.agentId,
      type: row.title,
      title: row.title,
      explanation: null,
      evidence: {},
      evidenceLabel: "Evidence recorded",
      createdAt: row.createdAt,
      createdAtLabel: formatResultTimestamp(row.createdAt),
      available: true,
    })),
    explanations: [],
    suggestions: input.suggestions.map((row) => ({
      id: row.id,
      runId: null,
      agentId: input.agentId,
      title: row.title,
      explanation: "",
      status: "RECORDED",
      evidence: {},
      evidenceLabel: "Evidence recorded",
      createdAt: row.createdAt,
      createdAtLabel: formatResultTimestamp(row.createdAt),
      resultHref: `/agents/my/${encodeURIComponent(input.agentId)}/results/${encodeURIComponent(row.id)}`,
      dyorHref: null,
      pairBuilderHref: `/agents/pair-builder?suggestion=${encodeURIComponent(row.id)}`,
      marketHref: null,
    })),
    proposals: input.proposals.map((row) => ({
      id: row.id,
      runId: null,
      agentId: input.agentId,
      suggestionId: null,
      title: row.title,
      status: "RECORDED",
      evidence: {},
      evidenceLabel: "Evidence recorded",
      createdAt: row.createdAt,
      createdAtLabel: formatResultTimestamp(row.createdAt),
      resultHref: `/agents/my/${encodeURIComponent(input.agentId)}/results/${encodeURIComponent(row.id)}`,
      dyorHref: null,
      pairBuilderHref: `/agents/pair-builder?proposal=${encodeURIComponent(row.id)}`,
      marketHref: null,
    })),
    nextCursor: null,
    totals: { signals: input.discoveries.length, suggestions: input.suggestions.length, proposals: input.proposals.length },
    latestSuggestionTitle: [...input.suggestions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.title ?? null,
  };
}

/** Reads the agents database when its result tables are present. A missing store returns null. */
export function durableResultsReader(): PrivateResultsReader {
  return {
    async read(input) {
      try {
        const db = agentsDatabase();
        if (!durableStoreReady(db)) return null;
        return await readPrivateResults(prismaRelatedSource(db), input);
      } catch {
        return null;
      }
    },
  };
}

export function prismaRelatedSource(db: AgentsDatabase): DurableRelatedSource {
  return {
    async getOwnedAgent(ownerId, agentId) {
      const row = await db.agentDefinition.findFirst({ where: { id: agentId, ownerId }, select: { id: true, ownerId: true } });
      return row ? { id: row.id, ownerId: row.ownerId } : null;
    },
    async listRuns(agentId) {
      const rows = await db.agentRun.findMany({
        where: { agentId },
        orderBy: { startedAt: "desc" },
        take: READ_WINDOW,
        select: { id: true, agentId: true, status: true, startedAt: true, errorSummary: true, proposalIds: true },
      });
      return rows.flatMap((row) => {
        const status = runStatus(row.status);
        if (!status || row.agentId !== agentId) return [];
        return [{
          id: row.id,
          agentId: row.agentId,
          status,
          startedAt: iso(row.startedAt),
          errorSummary: row.errorSummary,
          proposalIds: stringList(row.proposalIds),
        }];
      });
    },
    async listSignals(agentId) {
      const rows = await db.agentSignal.findMany({
        where: { agentId },
        orderBy: [{ observedAt: "desc" }, { id: "desc" }],
        take: READ_WINDOW,
      });
      return rows.flatMap((row) => (row.agentId === agentId ? [toStoredSignal(row)] : []));
    },
    async listSuggestions(agentId) {
      const rows = await db.agentSuggestion.findMany({
        where: { definitionId: agentId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: READ_WINDOW,
      });
      return rows.flatMap((row) => {
        const stored = toStoredSuggestion(row);
        return stored.agentId === agentId ? [stored] : [];
      });
    },
    async listProposals(agentId) {
      const runs = await db.agentRun.findMany({
        where: { agentId },
        select: { id: true, proposalIds: true, startedAt: true },
        take: READ_WINDOW,
      });
      const proposalIds = [...new Set(runs.flatMap((run) => stringList(run.proposalIds)))].slice(0, READ_WINDOW);
      const rows = await db.agentPairProposal.findMany({
        where: {
          OR: [
            { suggestion: { is: { definitionId: agentId } } },
            ...(proposalIds.length > 0 ? [{ id: { in: proposalIds } }] : []),
          ],
        },
        include: { suggestion: { select: { definitionId: true, runId: true, pairId: true } } },
        orderBy: { createdAt: "desc" },
        take: READ_WINDOW,
      });
      return rows.flatMap((row) => {
        if (row.suggestion && row.suggestion.definitionId !== agentId) return [];
        const run = runs.find((item) => stringList(item.proposalIds).includes(row.id));
        return [{
          id: row.id,
          agentId,
          runId: row.suggestion?.runId ?? run?.id ?? null,
          suggestionId: row.suggestionId,
          title: `${unreadPairSymbol(row.baseSymbol)}/${unreadPairSymbol(row.quoteSymbol)}`,
          status: row.status,
          evidence: record(row.sourceSignals),
          createdAt: iso(row.createdAt),
          baseToken: row.baseToken,
          quoteAsset: row.quoteAsset,
          pairId: row.executedPairId ?? row.suggestion?.pairId ?? null,
        }];
      });
    },
    async findSuggestion(agentId, id) {
      const row = await db.agentSuggestion.findFirst({ where: { id, definitionId: agentId } });
      if (!row) return null;
      const stored = toStoredSuggestion(row);
      return stored.agentId === agentId ? stored : null;
    },
    async findProposal(agentId, id) {
      const row = await db.agentPairProposal.findFirst({
        where: { id, suggestion: { is: { definitionId: agentId } } },
        include: { suggestion: { select: { definitionId: true, runId: true, pairId: true } } },
      });
      if (!row || row.suggestion?.definitionId !== agentId) return null;
      return {
        id: row.id,
        agentId,
        runId: row.suggestion.runId,
        suggestionId: row.suggestionId,
        title: `${unreadPairSymbol(row.baseSymbol)}/${unreadPairSymbol(row.quoteSymbol)}`,
        status: row.status,
        evidence: record(row.sourceSignals),
        createdAt: iso(row.createdAt),
        baseToken: row.baseToken,
        quoteAsset: row.quoteAsset,
        pairId: row.executedPairId ?? row.suggestion.pairId ?? null,
      };
    },
  };
}

function durableStoreReady(db: AgentsDatabase | null | undefined): boolean {
  if (!db) return false;
  const definition = db.agentDefinition as { findFirst?: unknown } | undefined;
  const run = db.agentRun as { findMany?: unknown } | undefined;
  const signal = db.agentSignal as { findMany?: unknown } | undefined;
  const suggestion = db.agentSuggestion as { findMany?: unknown; findFirst?: unknown } | undefined;
  const proposal = db.agentPairProposal as { findMany?: unknown } | undefined;
  return typeof definition?.findFirst === "function"
    && typeof run?.findMany === "function"
    && typeof signal?.findMany === "function"
    && typeof suggestion?.findMany === "function"
    && typeof suggestion?.findFirst === "function"
    && typeof proposal?.findMany === "function";
}

async function selectOwnedResult(
  source: DurableRelatedSource,
  agentId: string,
  input: PrivateResultsQuery,
  suggestions: StoredSuggestion[],
  proposals: StoredProposal[],
): Promise<{ selection: ResultSelection; suggestion: PrivateSuggestionView | null; proposal: PrivateProposalView | null }> {
  if (!input.suggestionRequested) return { selection: "none", suggestion: null, proposal: null };
  const id = parseResultId(input.suggestionId ?? null);
  if (!id) return { selection: "unavailable", suggestion: null, proposal: null };
  const suggestion = suggestions.find((row) => row.id === id && row.agentId === agentId) ?? await source.findSuggestion(agentId, id);
  if (suggestion && suggestion.agentId === agentId && suggestion.id === id) {
    return { selection: "selected", suggestion: toSuggestion(agentId, suggestion), proposal: null };
  }
  const proposal = proposals.find((row) => row.id === id && row.agentId === agentId) ?? await source.findProposal(agentId, id);
  if (proposal && proposal.agentId === agentId && proposal.id === id) {
    return { selection: "selected", suggestion: null, proposal: toProposal(agentId, proposal) };
  }
  return { selection: "unavailable", suggestion: null, proposal: null };
}

function toSignal(row: StoredSignal): PrivateSignalView {
  const explanation = explainSignal(row);
  return {
    id: row.id,
    runId: row.runId,
    agentId: row.agentId,
    type: row.type,
    title: explanation ?? (row.subjectRef ? `${row.type} · ${row.subjectRef}` : row.type),
    explanation,
    evidence: row.evidence,
    evidenceLabel: evidenceLabel({ ...row.evidence, source: row.source, subject: row.subjectRef }),
    createdAt: row.createdAt,
    createdAtLabel: formatResultTimestamp(row.createdAt),
    available: row.available,
  };
}

function toSuggestion(agentId: string, row: StoredSuggestion): PrivateSuggestionView {
  const lines = row.rationale.map((line) => line.trim()).filter(Boolean);
  return {
    id: row.id,
    runId: row.runId,
    agentId,
    title: row.title,
    explanation: lines.join("\n"),
    status: row.status,
    evidence: row.evidence,
    evidenceLabel: evidenceLabel(row.evidence),
    createdAt: row.createdAt,
    createdAtLabel: formatResultTimestamp(row.createdAt),
    resultHref: resultPath(agentId, row.id),
    ...resultHandoff({ id: row.id, kind: "suggestion", baseToken: row.baseToken, quoteAsset: row.quoteAsset, pairId: row.pairId, evidence: row.evidence }),
  };
}

function toProposal(agentId: string, row: StoredProposal): PrivateProposalView {
  return {
    id: row.id,
    runId: row.runId,
    agentId,
    suggestionId: row.suggestionId,
    title: row.title,
    status: row.status,
    evidence: row.evidence,
    evidenceLabel: evidenceLabel(row.evidence),
    createdAt: row.createdAt,
    createdAtLabel: formatResultTimestamp(row.createdAt),
    resultHref: resultPath(agentId, row.id),
    ...resultHandoff({ id: row.id, kind: "proposal", baseToken: row.baseToken, quoteAsset: row.quoteAsset, pairId: row.pairId, evidence: row.evidence }),
  };
}

function explanation(id: string, runId: string | null, agentId: string, text: string, createdAt: string): PrivateExplanationView {
  return { id, runId, agentId, text, createdAt, createdAtLabel: formatResultTimestamp(createdAt) };
}

function explainSignal(row: StoredSignal): string | null {
  if (!row.available || row.value == null || !Number.isFinite(row.value)) return null;
  const metric = Number.isInteger(row.value) ? String(row.value) : String(Math.round(row.value * 10) / 10);
  switch (row.type) {
    case "HOLDER_GROWTH":
      return row.value >= 0 ? `holder growth +${metric}%` : `holder growth ${metric}%`;
    case "LIQUIDITY_HEALTH":
      return row.normalizedScore >= 100 ? "liquidity healthy" : `liquidity $${metric}`;
    case "VOLUME_GROWTH":
      return row.value > 0 ? "24h volume accelerating" : `24h volume growth ${metric}%`;
    case "WHALE_ACCUMULATION":
      return `${metric} observed wallets accumulating`;
    case "WHALE_DISTRIBUTION":
      return `${metric} observed wallets distributing`;
    case "TRANSFER_VELOCITY":
      return `transfer velocity ${metric}`;
    case "BUY_SELL_IMBALANCE":
      return `buy/sell imbalance ${metric}`;
    case "MARKET_AGE":
      return `market age ${metric}h`;
    case "PAIR_MISSING_ON_PAIRFI":
      return row.value > 0 ? "pair missing on DEXOMO" : "pair already listed on DEXOMO";
    case "WALLET_ACTIVITY_SPIKE":
      return row.value > 0 ? "wallet activity spike" : "wallet activity quiet";
    default:
      return null;
  }
}

function resultPath(agentId: string, resultId: string): string {
  return `/agents/my/${encodeURIComponent(agentId)}/results/${encodeURIComponent(resultId)}`;
}

function pageBy<T extends { id: string; createdAt: string }>(rows: T[], cursor: SectionCursor | null, limit: number): { page: T[]; next: SectionCursor | null } {
  const sorted = [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const filtered = cursor ? sorted.filter((row) => row.createdAt < cursor.at || (row.createdAt === cursor.at && row.id < cursor.id)) : sorted;
  const page = filtered.slice(0, limit);
  const last = page[page.length - 1];
  return { page, next: filtered.length > limit && last ? { at: last.createdAt, id: last.id } : null };
}

function encodePageCursor(cursor: { signals: SectionCursor | null; suggestions: SectionCursor | null; proposals: SectionCursor | null }): string | null {
  const body: PageCursor = {};
  if (cursor.signals) body.signals = cursor.signals;
  if (cursor.suggestions) body.suggestions = cursor.suggestions;
  if (cursor.proposals) body.proposals = cursor.proposals;
  if (!body.signals && !body.suggestions && !body.proposals) return null;
  return Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
}

function decodePageCursor(value: string | null): PageCursor | null {
  if (!value || value.length > 800) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).some((key) => key !== "signals" && key !== "suggestions" && key !== "proposals")) return null;
    const signals = sectionCursor(record.signals);
    const suggestions = sectionCursor(record.suggestions);
    const proposals = sectionCursor(record.proposals);
    if (record.signals && !signals) return null;
    if (record.suggestions && !suggestions) return null;
    if (record.proposals && !proposals) return null;
    return { signals: signals ?? undefined, suggestions: suggestions ?? undefined, proposals: proposals ?? undefined };
  } catch {
    return null;
  }
}

function sectionCursor(value: unknown): SectionCursor | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.at !== "string" || typeof row.id !== "string") return null;
  if (Number.isNaN(Date.parse(row.at)) || !RESULT_ID.test(row.id)) return null;
  return { at: row.at, id: row.id };
}

function clampLimit(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(value)));
}

function formatResultTimestamp(isoValue: string): string {
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return isoValue;
  return `${new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date)} UTC`;
}

function runStatus(value: string): RunStatus | null {
  if (value === "REQUESTED" || value === "QUEUED" || value === "requested") return "requested";
  if (value === "RUNNING" || value === "running") return "running";
  if (value === "COMPLETED" || value === "completed") return "completed";
  if (value === "FAILED" || value === "CANCELLED" || value === "failed") return "failed";
  return null;
}

function toStoredSignal(row: {
  id: string;
  runId: string;
  agentId: string;
  type: string;
  value: number | null;
  normalizedScore: number;
  weight: number;
  available: boolean;
  evidence: unknown;
  observedAt: Date;
  source: string;
  subjectRef: string;
}): StoredSignal {
  return {
    id: row.id,
    runId: row.runId,
    agentId: row.agentId,
    type: row.type,
    value: row.value,
    normalizedScore: row.normalizedScore,
    weight: row.weight,
    available: row.available,
    evidence: record(row.evidence),
    createdAt: iso(row.observedAt),
    source: row.source,
    subjectRef: row.subjectRef,
  };
}

function toStoredSuggestion(row: {
  id: string;
  definitionId: string | null;
  runId: string | null;
  baseSymbol: string;
  quoteSymbol: string;
  rationale: unknown;
  signalData: unknown;
  status: string;
  createdAt: Date;
  baseToken: string;
  quoteAsset: string;
  pairId: string | null;
}): StoredSuggestion {
  const rationale = Array.isArray(row.rationale) ? row.rationale.filter((item): item is string => typeof item === "string") : [];
  const reasoning = record(record(row.signalData).reasoning);
  const extra = Array.isArray(reasoning.reasons) ? reasoning.reasons.filter((item): item is string => typeof item === "string") : [];
  return {
    id: row.id,
    agentId: row.definitionId ?? "",
    runId: row.runId,
    title: `${unreadPairSymbol(row.baseSymbol)}/${unreadPairSymbol(row.quoteSymbol)}`,
    rationale: [...rationale, ...extra.filter((line) => !rationale.includes(line))],
    status: row.status,
    evidence: record(row.signalData),
    createdAt: iso(row.createdAt),
    baseToken: row.baseToken,
    quoteAsset: row.quoteAsset,
    pairId: row.pairId,
  };
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
