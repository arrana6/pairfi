import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentResultsLoading, UserAgentDetail } from "../components/agents/definitions/user-agent-detail";
import { createAgent, getMyAgentDetail, listMyAgentCards } from "../lib/agents/definitions/service";
import { createMemoryAgentDefinitionStore } from "../lib/agents/definitions/store";
import { getTemplate } from "../lib/agents/definitions/templates";
import { createAgentOwnerId } from "../lib/agents/definitions/owner-id";
import {
  classifyResultJourney,
  durableResultsReader,
  evidenceLabel,
  parseResultId,
  prismaRelatedSource,
  readPrivateResults,
  resultHandoff,
  type DurableRelatedSource,
  type PrivateResultsPage,
} from "../lib/agents/definitions/private-results";
import type { AgentsDatabase } from "../lib/agents/db";
import type { RunStatus } from "../lib/agents/definitions/types";

const ownerA = createAgentOwnerId();
const ownerB = createAgentOwnerId();
const agentA = "agent-a";
const agentB = "agent-b";
const base = "0x1111111111111111111111111111111111111111";
const quote = "0x2222222222222222222222222222222222222222";
const secret = "Owner B secret reason";
const secretEvidence = "owner-b-secret-window";
const reason = "Owner A watched volume accelerate.";

type RunRow = { id: string; agentId: string; status: RunStatus; startedAt: string; errorSummary: string | null; proposalIds: string[] };
type SignalRow = {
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
type SuggestionRow = {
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
type ProposalRow = {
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

function signal(id: string, agentId: string, runId: string, evidence: Record<string, unknown>, createdAt: string): SignalRow {
  return {
    id,
    runId,
    agentId,
    type: "VOLUME_GROWTH",
    value: 48,
    normalizedScore: 80,
    weight: 1,
    available: true,
    evidence,
    createdAt,
    source: "owner-fixture",
    subjectRef: base,
  };
}

function suggestion(id: string, agentId: string, runId: string, title: string, rationale: string[], createdAt: string): SuggestionRow {
  return {
    id,
    agentId,
    runId,
    title,
    rationale,
    status: "SUGGESTED",
    evidence: { window: id === "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" ? secretEvidence : "owner-a-window" },
    createdAt,
    baseToken: base,
    quoteAsset: quote,
    pairId: "pairabc",
  };
}

const suggestionA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const suggestionAOld = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab";
const suggestionB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function fixture(runs: RunRow[]): DurableRelatedSource & { calls: string[] } {
  const calls: string[] = [];
  const signals = [
    signal("signal-a", agentA, "run-a", { window: "owner-a-window" }, "2026-10-05T12:00:00.000Z"),
    signal("signal-b", agentB, "run-b", { window: secretEvidence }, "2026-10-05T12:00:00.000Z"),
  ];
  const suggestions = [
    suggestion(suggestionA, agentA, "run-a", "rTSLA/USDG", [reason], "2026-10-05T12:00:00.000Z"),
    suggestion(suggestionAOld, agentA, "run-a", "rTSLA/USDG old", ["Older owner A reason."], "2026-10-05T11:00:00.000Z"),
    suggestion(suggestionB, agentB, "run-b", "SECRET/PAIR", [secret], "2026-10-05T12:30:00.000Z"),
  ];
  const proposals: ProposalRow[] = [
    {
      id: "proposal-a",
      agentId: agentA,
      runId: "run-a",
      suggestionId: suggestionA,
      title: "rTSLA/USDG",
      status: "AWAITING_APPROVAL",
      evidence: { source: "owner-a-evidence" },
      createdAt: "2026-10-05T12:05:00.000Z",
      baseToken: base,
      quoteAsset: quote,
      pairId: "pairabc",
    },
    {
      id: "proposal-b",
      agentId: agentB,
      runId: "run-b",
      suggestionId: suggestionB,
      title: "SECRET/PAIR",
      status: "AWAITING_APPROVAL",
      evidence: { source: secretEvidence },
      createdAt: "2026-10-05T12:35:00.000Z",
      baseToken: base,
      quoteAsset: quote,
      pairId: "secretpair",
    },
  ];
  return {
    calls,
    async getOwnedAgent(ownerId, agentId) {
      calls.push(`own:${ownerId}:${agentId}`);
      if (ownerId === ownerA && agentId === agentA) return { id: agentA, ownerId: ownerA };
      if (ownerId === ownerB && agentId === agentB) return { id: agentB, ownerId: ownerB };
      return null;
    },
    async listRuns(agentId) {
      calls.push(`runs:${agentId}`);
      return runs.filter((run) => run.agentId === agentId).concat(runs.filter((run) => run.agentId !== agentId));
    },
    async listSignals() {
      calls.push("signals");
      return signals;
    },
    async listSuggestions() {
      calls.push("suggestions");
      return suggestions;
    },
    async listProposals() {
      calls.push("proposals");
      return proposals;
    },
    async findSuggestion(_agentId, id) {
      calls.push(`find-suggestion:${id}`);
      return suggestions.find((row) => row.id === id) ?? null;
    },
    async findProposal(_agentId, id) {
      calls.push(`find-proposal:${id}`);
      return proposals.find((row) => row.id === id) ?? null;
    },
  };
}

function completedRuns(): RunRow[] {
  return [
    { id: "run-a", agentId: agentA, status: "completed", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null, proposalIds: ["proposal-a", "suggestion:missing-recorded"] },
    { id: "run-b", agentId: agentB, status: "completed", startedAt: "2026-10-05T12:30:00.000Z", errorSummary: null, proposalIds: ["proposal-b"] },
  ];
}

function assertPrivate(page: PrivateResultsPage | null) {
  assert.ok(page);
  assert.equal(JSON.stringify(page).includes(secret), false);
  assert.equal(JSON.stringify(page).includes(secretEvidence), false);
  assert.equal(JSON.stringify(page).includes("proposal-b"), false);
  assert.equal(JSON.stringify(page).includes("signal-b"), false);
  assert.equal(JSON.stringify(page).includes(suggestionB), false);
}

async function main() {
  assert.equal(parseResultId("../etc/passwd"), null);
  assert.equal(parseResultId("suggestion?x=1"), null);
  assert.equal(parseResultId(suggestionA), suggestionA);
  assert.equal(evidenceLabel({ window: "owner-a-window", nested: { hidden: true } }), "window: owner-a-window");
  const handoff = resultHandoff({ id: suggestionA, kind: "suggestion", baseToken: base, quoteAsset: quote, pairId: "pairabc" });
  assert.match(handoff.dyorHref ?? "", /\/agents\/dyor\?/);
  assert.match(handoff.pairBuilderHref ?? "", /\/agents\/pair-builder\?suggestion=/);
  assert.equal(handoff.marketHref, "/pairs/pairabc");
  assert.equal(classifyResultJourney([{ id: "run", status: "requested", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null }], 0).status, "pending");
  assert.equal(classifyResultJourney([{ id: "run", status: "failed", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: "scan failed" }], 0).status, "error");
  assert.equal(classifyResultJourney([{ id: "run", status: "completed", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null }], 0).status, "empty");
  assert.equal(classifyResultJourney([{ id: "run", status: "completed", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null }], 2).status, "completed");

  const source = fixture(completedRuns());
  const owned = await readPrivateResults(source, { ownerId: ownerA, agentId: agentA, suggestionId: suggestionA, suggestionRequested: true });
  assertPrivate(owned);
  assert.equal(owned?.status, "completed");
  assert.equal(owned?.agentId, agentA);
  assert.equal(owned?.runId, "run-a");
  assert.equal(owned?.runStatus, "completed");
  assert.equal(owned?.selection, "selected");
  assert.equal(owned?.selectedSuggestion?.id, suggestionA);
  assert.equal(owned?.selectedSuggestion?.runId, "run-a");
  assert.equal(owned?.selectedSuggestion?.explanation, reason);
  assert.match(owned?.selectedSuggestion?.evidenceLabel ?? "", /owner-a-window/);
  assert.equal(owned?.signals[0]?.explanation, "24h volume accelerating");
  assert.equal(owned?.signals[0]?.runId, "run-a");
  assert.equal(owned?.signals[0]?.agentId, agentA);
  assert.match(owned?.signals[0]?.createdAtLabel ?? "", /UTC$/);
  assert.ok(owned?.explanations.some((row) => row.text === reason && row.agentId === agentA && row.runId === "run-a"));
  assert.equal(owned?.suggestions[0]?.status, "SUGGESTED");
  assert.equal(owned?.proposals.some((row) => row.id === "proposal-a" && row.status === "AWAITING_APPROVAL"), true);
  assert.equal(owned?.proposals.some((row) => row.id === "suggestion:missing-recorded" && row.runId === "run-a"), true);
  assert.match(owned?.selectedSuggestion?.dyorHref ?? "", /baseToken=0x1111111111111111111111111111111111111111/);
  assert.match(owned?.selectedSuggestion?.pairBuilderHref ?? "", /suggestion=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
  assert.equal(owned?.selectedSuggestion?.marketHref, "/pairs/pairabc");
  assert.match(owned?.selectedSuggestion?.resultHref ?? "", /\/agents\/my\/agent-a\/results\/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa$/);

  const callsBeforeCross = source.calls.length;
  const crossedAgent = await readPrivateResults(source, { ownerId: ownerA, agentId: agentB, suggestionId: suggestionB, suggestionRequested: true });
  assert.equal(crossedAgent, null);
  assert.equal(source.calls.slice(callsBeforeCross).includes("signals"), false);
  const crossedOwner = await readPrivateResults(source, { ownerId: ownerB, agentId: agentA, suggestionId: suggestionA, suggestionRequested: true });
  assert.equal(crossedOwner, null);
  const foreignSuggestion = await readPrivateResults(source, { ownerId: ownerA, agentId: agentA, suggestionId: suggestionB, suggestionRequested: true });
  assertPrivate(foreignSuggestion);
  assert.equal(foreignSuggestion?.selection, "unavailable");
  assert.equal(foreignSuggestion?.selectedSuggestion, null);
  const foreignRunCursor = Buffer.from(JSON.stringify({ suggestions: { at: "2026-10-05T12:30:00.000Z", id: suggestionB } }), "utf8").toString("base64url");
  const paged = await readPrivateResults(source, { ownerId: ownerA, agentId: agentA, cursor: foreignRunCursor, limit: 1 });
  assertPrivate(paged);
  assert.equal(paged?.suggestions.length, 1);
  assert.equal(paged?.suggestions[0]?.id, suggestionA);
  const firstPage = await readPrivateResults(source, { ownerId: ownerA, agentId: agentA, limit: 1 });
  assert.equal(firstPage?.suggestions[0]?.id, suggestionA);
  assert.ok(firstPage?.nextCursor);
  const secondPage = await readPrivateResults(source, { ownerId: ownerA, agentId: agentA, cursor: firstPage?.nextCursor, limit: 1 });
  assertPrivate(secondPage);
  assert.equal(secondPage?.suggestions[0]?.id, suggestionAOld);
  assert.equal(secondPage?.suggestions.some((row) => row.id === suggestionA), false);

  const pending = await readPrivateResults({
    ...fixture([{ id: "run-a", agentId: agentA, status: "running", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null, proposalIds: [] }]),
    async listSignals() { return []; },
    async listSuggestions() { return []; },
    async listProposals() { return []; },
  }, { ownerId: ownerA, agentId: agentA });
  assert.equal(pending?.status, "pending");
  const failed = await readPrivateResults({
    ...fixture([]),
    async listRuns() {
      return [{ id: "run-a", agentId: agentA, status: "failed", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: "scan failed", proposalIds: [] }];
    },
    async listSignals() { return []; },
    async listSuggestions() { return []; },
    async listProposals() { return []; },
  }, { ownerId: ownerA, agentId: agentA });
  assert.equal(failed?.status, "error");
  assert.equal(failed?.errorSummary, "scan failed");
  const empty = await readPrivateResults({
    ...fixture([]),
    async listRuns() {
      return [{ id: "run-a", agentId: agentA, status: "completed", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null, proposalIds: [] }];
    },
    async listSignals() { return []; },
    async listSuggestions() { return []; },
    async listProposals() { return []; },
  }, { ownerId: ownerA, agentId: agentA });
  assert.equal(empty?.status, "empty");

  const queries: unknown[] = [];
  const db = {
    agentDefinition: {
      async findFirst(args: { where: { id: string; ownerId: string } }) {
        queries.push(args.where);
        return args.where.ownerId === ownerA && args.where.id === agentA ? { id: agentA, ownerId: ownerA } : null;
      },
    },
    agentRun: {
      async findMany(args: { where: { agentId: string } }) {
        queries.push(args.where);
        assert.equal(args.where.agentId, agentA);
        return [];
      },
    },
    agentSignal: {
      async findMany(args: { where: { agentId: string } }) {
        queries.push(args.where);
        assert.equal(args.where.agentId, agentA);
        return [{
          id: "signal-a",
          runId: "run-a",
          agentId: agentB,
          type: "VOLUME_GROWTH",
          value: 1,
          normalizedScore: 1,
          weight: 1,
          available: true,
          evidence: { window: secretEvidence },
          observedAt: new Date("2026-10-05T12:00:00.000Z"),
          source: "hostile",
          subjectRef: base,
        }];
      },
    },
    agentSuggestion: {
      async findMany(args: { where: { definitionId: string } }) {
        queries.push(args.where);
        assert.equal(args.where.definitionId, agentA);
        return [];
      },
      async findFirst(args: { where: { id: string; definitionId: string } }) {
        queries.push(args.where);
        assert.equal(args.where.definitionId, agentA);
        assert.equal(args.where.id, suggestionB);
        return null;
      },
    },
    agentPairProposal: {
      async findMany() { return []; },
      async findFirst() { return null; },
    },
  };
  const denied = await readPrivateResults(prismaRelatedSource(db as unknown as AgentsDatabase), {
    ownerId: ownerA,
    agentId: agentB,
    suggestionId: suggestionB,
    suggestionRequested: true,
  });
  assert.equal(denied, null);
  assert.deepEqual(queries, [{ id: agentB, ownerId: ownerA }]);
  queries.length = 0;
  const scoped = await readPrivateResults(prismaRelatedSource(db as unknown as AgentsDatabase), {
    ownerId: ownerA,
    agentId: agentA,
    suggestionId: suggestionB,
    suggestionRequested: true,
  });
  assert.equal(scoped?.selection, "unavailable");
  assert.equal(JSON.stringify(scoped).includes(secretEvidence), false);
  assert.equal(scoped?.signals.length, 0);

  delete process.env.AGENTS_DATABASE_URL;
  const missingStore = await durableResultsReader().read({ ownerId: ownerA, agentId: agentA });
  assert.equal(missingStore, null);

  const template = getTemplate("rwa-scout");
  const store = createMemoryAgentDefinitionStore();
  const draft = {
    templateId: template.id,
    name: "Early RWA Hunter",
    instructions: template.instructions,
    strategyConfig: template.strategyConfig,
    schedulePreset: "hourly" as const,
    enabled: true,
    ownerWallet: null,
  };
  await createAgent(store, { ...draft, ownerId: ownerA }, { now: new Date("2026-10-05T12:00:00.000Z"), id: agentA });
  await createAgent(store, { ...draft, ownerId: ownerB, name: "Other hunter" }, { now: new Date("2026-10-05T12:00:00.000Z"), id: agentB });
  const reader = {
    async read(input: { ownerId: string; agentId: string; suggestionId?: string | null; suggestionRequested?: boolean; cursor?: string | null; limit?: number }) {
      return readPrivateResults(fixture(completedRuns()), input);
    },
  };
  assert.equal(await getMyAgentDetail(store, ownerA, agentB, undefined, { resultsReader: reader, suggestionId: suggestionB, suggestionRequested: true }), null);
  const detail = await getMyAgentDetail(store, ownerA, agentA, undefined, { resultsReader: reader, suggestionId: suggestionA, suggestionRequested: true });
  assert.ok(detail);
  assert.equal(detail?.results.selection, "selected");
  assert.equal(detail?.suggestions, 2);
  assert.equal(JSON.stringify(detail).includes(secret), false);
  const cards = await listMyAgentCards(store, ownerA, undefined, reader);
  assert.equal(cards.length, 1);
  assert.equal(cards[0]?.id, agentA);
  assert.equal(JSON.stringify(cards).includes(secret), false);
  const markup = renderToStaticMarkup(React.createElement(UserAgentDetail, { detail: detail! }));
  assert.match(markup, /data-results-status="completed"/);
  assert.match(markup, /24h volume accelerating/);
  assert.match(markup, new RegExp(reason));
  assert.match(markup, /AWAITING_APPROVAL/);
  assert.match(markup, /data-selected-suggestion="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"/);
  assert.match(markup, /data-dyor-href="\/agents\/dyor\?/);
  assert.match(markup, /data-pair-builder-href="\/agents\/pair-builder\?suggestion=/);
  assert.match(markup, /data-market-href="\/pairs\/pairabc"/);
  assert.match(markup, /owner-a-window/);
  assert.equal(markup.includes(secret), false);
  const unavailable = await getMyAgentDetail(store, ownerA, agentA, undefined, { resultsReader: reader, suggestionId: suggestionB, suggestionRequested: true });
  const unavailableMarkup = renderToStaticMarkup(React.createElement(UserAgentDetail, { detail: unavailable! }));
  assert.match(unavailableMarkup, /data-suggestion-selection="unavailable"/);
  assert.equal(unavailableMarkup.includes(secret), false);
  const loading = renderToStaticMarkup(React.createElement(AgentResultsLoading));
  assert.match(loading, /data-results-status="loading"/);
  assert.match(loading, /Loading results/);
  const pendingDetail = await getMyAgentDetail(store, ownerA, agentA, undefined, {
    resultsReader: {
      async read(input) {
        return readPrivateResults({
          ...fixture([]),
          async listRuns() {
            return [{ id: "run-a", agentId: agentA, status: "requested", startedAt: "2026-10-05T12:00:00.000Z", errorSummary: null, proposalIds: [] }];
          },
          async listSignals() { return []; },
          async listSuggestions() { return []; },
          async listProposals() { return []; },
        }, input);
      },
    },
  });
  assert.match(renderToStaticMarkup(React.createElement(UserAgentDetail, { detail: pendingDetail! })), /data-results-status="pending"/);
  const errorDetail = await getMyAgentDetail(store, ownerA, agentA, undefined, {
    resultsReader: {
      async read() {
        return {
          status: "error" as const,
          agentId: agentA,
          runId: "run-a",
          runStatus: "failed" as const,
          errorSummary: "scan failed",
          selection: "none" as const,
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
      },
    },
  });
  assert.match(renderToStaticMarkup(React.createElement(UserAgentDetail, { detail: errorDetail! })), /data-results-status="error"/);
  assert.match(renderToStaticMarkup(React.createElement(UserAgentDetail, { detail: errorDetail! })), /scan failed/);
  const emptyDetail = await getMyAgentDetail(store, ownerA, agentA);
  assert.match(renderToStaticMarkup(React.createElement(UserAgentDetail, { detail: emptyDetail! })), /data-results-status="empty"|data-results-status="pending"/);

  const privateResultsSource = readFileSync(new URL("../lib/agents/definitions/private-results.ts", import.meta.url), "utf8");
  assert.match(privateResultsSource, /unreadPairSymbol/);
  assert.doesNotMatch(privateResultsSource, /title: `\$\{row\.baseSymbol\}\/\$\{row\.quoteSymbol\}`/);

  console.log("private agent results: ok");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
