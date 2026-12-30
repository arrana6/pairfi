import { emptyOwnerFeedback, isOwnerFeedbackActivity, type OwnerFeedback, type OwnerFeedbackReader } from "@/lib/agents/feedback";
import { attachedResearchIssue, parseMarketScope } from "@/lib/terminal/market-scope";
import { describeAgentRun, scanSummaryText, walletMetricLabel } from "@/lib/terminal/scan-status";
import { activityLabel, type ActivityKind } from "@/lib/agents/definitions/activity";
import { parseDraft } from "@/lib/agents/definitions/draft";
import { noopAgentRunWorker, type AgentRunHandoff, type AgentRunWorker } from "@/lib/agents/definitions/executor";
import { isAgentOwnerId } from "@/lib/agents/definitions/owner-id";
import { nextRunAt, scheduleLabel, type SchedulePresetId } from "@/lib/agents/definitions/schedule";
import type { AgentDefinitionStore } from "@/lib/agents/definitions/store";
import { describeStrategy, placeholderStrategyCompiler, type StrategyConfig } from "@/lib/agents/definitions/strategy";
import {
  resultsFromRuns,
  type PrivateResultsPage,
  type PrivateResultsReader,
} from "@/lib/agents/definitions/private-results";
import { getTemplate } from "@/lib/agents/definitions/templates";
import {
  emptyAgentRelatedReader,
  RUN_STATUS_LABELS,
  SIGNAL_LABELS,
  type AgentActivityRecord,
  type AgentDefinitionRecord,
  type AgentDraft,
  type AgentRelatedReadModel,
  type AgentRelatedReader,
  type AgentRunRecord,
  type RelatedItem,
  type RunStatus,
} from "@/lib/agents/definitions/types";

export class AgentDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentDefinitionError";
  }
}

export type MyAgentCard = {
  id: string;
  name: string;
  templateTitle: string;
  enabled: boolean;
  running: boolean;
  stateLabel: "Enabled" | "Running" | "Paused";
  scheduleLabel: string;
  lastRunLabel: string;
  nextRunLabel: string;
  discoveries: number;
  suggestions: number;
  latestResult: string;
  scanSummary: string;
  scopeLabel?: string;
  marketHref?: string | null;
  activityLabel?: "Idle" | "Running" | "Run requested";
  signalLabel?: string;
  matchLabel?: string;
  latestSuggestionLabel?: string;
};

export type RunView = {
  id: string;
  status: RunStatus;
  statusLabel: string;
  startedLabel: string;
  completedLabel: string;
  scannedAssets: number;
  scannedPools: number;
  scannedWallets: number;
  scannedAssetsLabel: string;
  scannedPoolsLabel: string;
  scannedWalletsLabel: string;
  transfersLabel: string;
  scanSummary: string;
  signalsGenerated: number;
  suggestionsCreated: number;
  errorSummary: string | null;
};

export type ActivityView = {
  id: string;
  kind: ActivityKind;
  label: string;
  createdAt: string;
  createdAtLabel: string;
};

export type RelatedView = RelatedItem & { createdAtLabel: string };

export type MyAgentDetail = MyAgentCard & {
  templateId: AgentDefinitionRecord["template"];
  templateDescription: string;
  signalLabels: readonly string[];
  instructions: string;
  strategyConfig: StrategyConfig;
  schedulePreset: SchedulePresetId;
  strategy: readonly { label: string; value: string }[];
  runs: readonly RunView[];
  discoveriesList: readonly RelatedView[];
  suggestionsList: readonly RelatedView[];
  proposalsList: readonly RelatedView[];
  activity: readonly ActivityView[];
  results: PrivateResultsPage;
  ownerFeedback: OwnerFeedback;
};

export type AgentDetailQuery = {
  resultsReader?: PrivateResultsReader;
  feedbackReader?: OwnerFeedbackReader;
  suggestionId?: string | null;
  suggestionRequested?: boolean;
  cursor?: string | null;
  limit?: number;
};

type CreateInput = AgentDraft | (Partial<AgentDraft> & Record<string, unknown>);

function fail(issues: string[]): never {
  throw new AgentDefinitionError(issues[0] ?? "Agent configuration is invalid.");
}

function assertOwner(ownerId: string) {
  if (!isAgentOwnerId(ownerId)) throw new AgentDefinitionError("Owner is required.");
}

function formatTimestamp(iso: string | null, empty: string): string {
  if (!iso) return empty;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return empty;
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date) + " UTC"
  );
}

function sortNewest<T extends { startedAt?: string; createdAt?: string }>(rows: T[], key: "startedAt" | "createdAt"): T[] {
  return [...rows].sort((a, b) => String(b[key]).localeCompare(String(a[key])));
}

async function requireDefinition(store: AgentDefinitionStore, ownerId: string, id: string): Promise<AgentDefinitionRecord> {
  assertOwner(ownerId);
  const row = await store.getDefinition(ownerId, id);
  if (!row) throw new AgentDefinitionError("Agent not found.");
  return row;
}

function cardFrom(
  definition: AgentDefinitionRecord,
  runs: AgentRunRecord[],
  discoveries: number,
  suggestions: number,
  suggestionTitle: string | null,
): MyAgentCard {
  const latest = sortNewest(runs, "startedAt")[0];
  const running = latest?.status === "running";
  const coverage = latest ? observationCoverage(latest.metadata) : null;
  const scope = parseMarketScope(definition.instructions);
  const read = describeAgentRun({
    status: latest?.status ?? null,
    signals: latest?.signalsGenerated ?? null,
    suggestions: latest ? latest.suggestionsCreated : null,
    dataAvailable: coverage ? coverage.dataAvailable : null,
    coverageRecorded: coverage != null,
    suggestionTitle,
  });
  return {
    id: definition.id,
    name: definition.name,
    templateTitle: getTemplate(definition.template).title,
    enabled: definition.enabled,
    running,
    stateLabel: running ? "Running" : definition.enabled ? "Enabled" : "Paused",
    scheduleLabel: scheduleLabel(definition.schedulePreset),
    lastRunLabel: formatTimestamp(definition.lastRunAt, "Never"),
    nextRunLabel: formatTimestamp(definition.nextRunAt, "Not scheduled"),
    discoveries,
    suggestions,
    latestResult: latest ? RUN_STATUS_LABELS[latest.status] : "No runs yet",
    scanSummary: latest
      ? scanSummaryText({
          recorded: coverage != null,
          dataAvailable: coverage?.dataAvailable ?? null,
          assets: coverage?.assets ?? null,
          pools: coverage?.pools ?? null,
          signals: latest.signalsGenerated,
          suggestions: latest.suggestionsCreated,
        })
      : "No runs yet",
    scopeLabel: scope ? `${scope.pairLabel} · ${scope.window}` : "Not attached to one market",
    marketHref: scope?.href ?? null,
    activityLabel: read.activityLabel,
    signalLabel: read.signalLabel,
    matchLabel: read.matchLabel,
    latestSuggestionLabel: read.suggestionLabel,
  };
}

function relatedView(items: readonly RelatedItem[]): RelatedView[] {
  return items.map((item) => ({ ...item, createdAtLabel: formatTimestamp(item.createdAt, item.createdAt) }));
}

type ObservationCoverage = {
  assets: number | null;
  pools: number | null;
  wallets: number | null;
  transfers: number | null;
  dataAvailable: boolean;
};

function observationCoverage(metadata: Record<string, unknown> | undefined): ObservationCoverage | null {
  const raw = metadata?.observation;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.dataAvailable !== "boolean") return null;
  return {
    assets: countOrNull(row.assets),
    pools: countOrNull(row.pools),
    wallets: countOrNull(row.wallets),
    transfers: countOrNull(row.transfers),
    dataAvailable: row.dataAvailable,
  };
}

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function recordedMetric(coverage: ObservationCoverage | null, key: "assets" | "pools" | "transfers"): string {
  if (!coverage) return "Not recorded";
  const value = coverage[key];
  return value == null ? "Unavailable" : String(value);
}

export async function createAgent(
  store: AgentDefinitionStore,
  input: CreateInput & { ownerId: string },
  options: { now?: Date; id?: string } = {},
): Promise<AgentDefinitionRecord> {
  assertOwner(input.ownerId);
  const { ownerId, ...draftInput } = input;
  const draft = parseDraft(draftInput);
  if (!draft.ok) fail(draft.issues);
  const compilation = placeholderStrategyCompiler.compile({
    instructions: draft.value.instructions,
    strategyConfig: draft.value.strategyConfig,
  });
  if (!compilation.valid || compilation.query !== null) fail([...compilation.issues]);
  const researchIssue = attachedResearchIssue(draft.value.instructions);
  if (researchIssue) fail([researchIssue]);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const record: AgentDefinitionRecord = {
    id: options.id ?? crypto.randomUUID(),
    ownerId,
    ownerWallet: draft.value.ownerWallet,
    name: draft.value.name,
    template: draft.value.templateId,
    instructions: draft.value.instructions,
    strategyConfig: draft.value.strategyConfig,
    schedulePreset: draft.value.schedulePreset,
    enabled: draft.value.enabled,
    createdAt: nowIso,
    updatedAt: nowIso,
    lastRunAt: null,
    nextRunAt: draft.value.enabled ? nextRunAt(now, draft.value.schedulePreset) : null,
  };
  await store.insertDefinition(record);
  await store.insertActivity(activity(record.id, "AGENT_CREATED", nowIso, { template: record.template, schedulePreset: record.schedulePreset }));
  return record;
}

export async function updateAgent(
  store: AgentDefinitionStore,
  ownerId: string,
  id: string,
  input: unknown,
  options: { now?: Date } = {},
): Promise<AgentDefinitionRecord> {
  const current = await requireDefinition(store, ownerId, id);
  const draft = parseDraft(input);
  if (!draft.ok) fail(draft.issues);
  const compilation = placeholderStrategyCompiler.compile({
    instructions: draft.value.instructions,
    strategyConfig: draft.value.strategyConfig,
  });
  if (!compilation.valid || compilation.query !== null) fail([...compilation.issues]);
  const researchIssue = attachedResearchIssue(draft.value.instructions);
  if (researchIssue) fail([researchIssue]);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const next: AgentDefinitionRecord = {
    ...current,
    ownerWallet: draft.value.ownerWallet,
    name: draft.value.name,
    template: draft.value.templateId,
    instructions: draft.value.instructions,
    strategyConfig: draft.value.strategyConfig,
    schedulePreset: draft.value.schedulePreset,
    enabled: draft.value.enabled,
    updatedAt: nowIso,
    nextRunAt: draft.value.enabled ? nextRunAt(now, draft.value.schedulePreset) : null,
  };
  await store.updateDefinition(next);
  await store.insertActivity(activity(id, "AGENT_UPDATED", nowIso, { template: next.template, schedulePreset: next.schedulePreset }));
  if (current.enabled && !next.enabled) await store.insertActivity(activity(id, "AGENT_PAUSED", nowIso, {}));
  if (!current.enabled && next.enabled) await store.insertActivity(activity(id, "AGENT_RESUMED", nowIso, {}));
  return next;
}

export async function pauseAgent(
  store: AgentDefinitionStore,
  ownerId: string,
  id: string,
  now = new Date(),
): Promise<AgentDefinitionRecord> {
  const current = await requireDefinition(store, ownerId, id);
  if (!current.enabled) return current;
  const nowIso = now.toISOString();
  const next = { ...current, enabled: false, nextRunAt: null, updatedAt: nowIso };
  await store.updateDefinition(next);
  await store.insertActivity(activity(id, "AGENT_PAUSED", nowIso, {}));
  return next;
}

export async function resumeAgent(
  store: AgentDefinitionStore,
  ownerId: string,
  id: string,
  now = new Date(),
): Promise<AgentDefinitionRecord> {
  const current = await requireDefinition(store, ownerId, id);
  if (current.enabled) return current;
  const nowIso = now.toISOString();
  const next = { ...current, enabled: true, nextRunAt: nextRunAt(now, current.schedulePreset), updatedAt: nowIso };
  await store.updateDefinition(next);
  await store.insertActivity(activity(id, "AGENT_RESUMED", nowIso, {}));
  return next;
}

export async function requestAgentRun(
  store: AgentDefinitionStore,
  ownerId: string,
  id: string,
  now = new Date(),
  worker: AgentRunWorker = noopAgentRunWorker,
): Promise<AgentRunRecord> {
  const current = await requireDefinition(store, ownerId, id);
  const compilation = placeholderStrategyCompiler.compile({
    instructions: current.instructions,
    strategyConfig: current.strategyConfig,
  });
  if (!compilation.valid || compilation.query !== null) fail([...compilation.issues]);
  const nowIso = now.toISOString();
  const run: AgentRunRecord = {
    id: crypto.randomUUID(),
    agentId: current.id,
    startedAt: nowIso,
    completedAt: null,
    status: "requested",
    scannedAssets: 0,
    scannedPools: 0,
    scannedWallets: 0,
    signalsGenerated: 0,
    suggestionsCreated: 0,
    errorSummary: null,
    metadata: { source: "run_now", execution: "requested", executed: false, chainWrite: false, query: null },
  };
  await store.insertRun(run);
  await store.updateDefinition({
    ...current,
    lastRunAt: nowIso,
    updatedAt: nowIso,
    nextRunAt: current.enabled ? nextRunAt(now, current.schedulePreset) : null,
  });
  await store.insertActivity(activity(current.id, "RUN_STARTED", nowIso, { runId: run.id }));
  const handoff: AgentRunHandoff = {
    runId: run.id,
    agentId: current.id,
    ownerId,
    template: current.template,
    instructions: current.instructions,
    strategyConfig: current.strategyConfig,
    schedulePreset: current.schedulePreset,
    compilation,
  };
  await worker.acceptRun(handoff);
  return run;
}

export async function listMyAgentCards(
  store: AgentDefinitionStore,
  ownerId: string,
  reader: AgentRelatedReader = emptyAgentRelatedReader,
  resultsReader?: PrivateResultsReader,
): Promise<MyAgentCard[]> {
  if (!isAgentOwnerId(ownerId)) return [];
  const definitions = await store.listDefinitions(ownerId);
  const cards: MyAgentCard[] = [];
  for (const definition of definitions) {
    const [runs, related] = await Promise.all([
      store.listRuns(definition.id),
      ownedRelated(ownerId, definition.id, reader, resultsReader),
    ]);
    cards.push(cardFrom(definition, runs, related.discoveries, related.suggestions, related.suggestionTitle));
  }
  return cards;
}

export async function getAgentEditorState(
  store: AgentDefinitionStore,
  ownerId: string,
  id: string,
): Promise<Pick<AgentDraft, "templateId" | "name" | "instructions" | "strategyConfig" | "schedulePreset" | "enabled"> | null> {
  if (!isAgentOwnerId(ownerId)) return null;
  const definition = await store.getDefinition(ownerId, id);
  if (!definition) return null;
  return {
    templateId: definition.template,
    name: definition.name,
    instructions: definition.instructions,
    strategyConfig: definition.strategyConfig,
    schedulePreset: definition.schedulePreset,
    enabled: definition.enabled,
  };
}

export async function getMyAgentDetail(
  store: AgentDefinitionStore,
  ownerId: string,
  id: string,
  reader: AgentRelatedReader = emptyAgentRelatedReader,
  query: AgentDetailQuery = {},
): Promise<MyAgentDetail | null> {
  if (!isAgentOwnerId(ownerId)) return null;
  const definition = await store.getDefinition(ownerId, id);
  if (!definition) return null;
  const [runs, events, related, durable, ownerFeedback] = await Promise.all([
    store.listRuns(definition.id),
    store.listActivity(definition.id),
    reader.read(definition.id),
    query.resultsReader
      ? query.resultsReader.read({
          ownerId,
          agentId: definition.id,
          suggestionId: query.suggestionId,
          suggestionRequested: query.suggestionRequested,
          cursor: query.cursor,
          limit: query.limit,
        })
      : Promise.resolve(null),
    query.feedbackReader ? query.feedbackReader.read(definition.id) : Promise.resolve(emptyOwnerFeedback()),
  ]);
  const results = durable ?? resultsFromRuns({
    agentId: definition.id,
    runs,
    discoveries: related.discoveries,
    suggestions: related.suggestions,
    proposals: related.proposals,
  });
  const visibleRelated: AgentRelatedReadModel = durable
    ? {
        discoveries: results.signals.map((row) => ({ id: row.id, title: row.title, createdAt: row.createdAt })),
        suggestions: results.suggestions.map((row) => ({ id: row.id, title: row.title, createdAt: row.createdAt })),
        proposals: results.proposals.map((row) => ({ id: row.id, title: row.title, createdAt: row.createdAt })),
      }
    : related;
  const template = getTemplate(definition.template);
  const visibleActivity = sortNewest(events, "createdAt").flatMap((event) => {
    if (isOwnerFeedbackActivity(event)) return [];
    const label = activityLabel(event.kind);
    if (!label) return [];
    const view: ActivityView = { id: event.id, kind: event.kind, label, createdAt: event.createdAt, createdAtLabel: formatTimestamp(event.createdAt, event.createdAt) };
    return [view];
  });
  return {
    ...cardFrom(
      definition,
      runs,
      durable ? results.totals.signals : visibleRelated.discoveries.length,
      durable ? results.totals.suggestions : visibleRelated.suggestions.length,
      durable ? results.latestSuggestionTitle : newestTitle(visibleRelated.suggestions),
    ),
    templateId: definition.template,
    templateDescription: template.description,
    signalLabels: template.signalCategories.map((category) => SIGNAL_LABELS[category]),
    instructions: definition.instructions,
    strategyConfig: definition.strategyConfig,
    schedulePreset: definition.schedulePreset,
    strategy: describeStrategy(definition.strategyConfig),
    runs: sortNewest(runs, "startedAt").map((run) => {
      const coverage = observationCoverage(run.metadata);
      return {
        id: run.id,
        status: run.status,
        statusLabel: RUN_STATUS_LABELS[run.status],
        startedLabel: formatTimestamp(run.startedAt, run.startedAt),
        completedLabel: formatTimestamp(run.completedAt, "—"),
        scannedAssets: run.scannedAssets,
        scannedPools: run.scannedPools,
        scannedWallets: run.scannedWallets,
        scannedAssetsLabel: recordedMetric(coverage, "assets"),
        scannedPoolsLabel: recordedMetric(coverage, "pools"),
        scannedWalletsLabel: walletMetricLabel(coverage != null, coverage?.wallets ?? null),
        transfersLabel: recordedMetric(coverage, "transfers"),
        scanSummary: scanSummaryText({
          recorded: coverage != null,
          dataAvailable: coverage?.dataAvailable ?? null,
          assets: coverage?.assets ?? null,
          pools: coverage?.pools ?? null,
          signals: run.signalsGenerated,
          suggestions: run.suggestionsCreated,
        }),
        signalsGenerated: run.signalsGenerated,
        suggestionsCreated: run.suggestionsCreated,
        errorSummary: run.errorSummary,
      };
    }),
    discoveriesList: relatedView(visibleRelated.discoveries),
    suggestionsList: relatedView(visibleRelated.suggestions),
    proposalsList: relatedView(visibleRelated.proposals),
    activity: visibleActivity,
    results,
    ownerFeedback,
  };
}

async function ownedRelated(
  ownerId: string,
  agentId: string,
  reader: AgentRelatedReader,
  resultsReader: PrivateResultsReader | undefined,
): Promise<{ discoveries: number; suggestions: number; suggestionTitle: string | null }> {
  const page = resultsReader ? await resultsReader.read({ ownerId, agentId, limit: 1 }) : null;
  if (page) return { discoveries: page.totals.signals, suggestions: page.totals.suggestions, suggestionTitle: page.latestSuggestionTitle };
  const related = await reader.read(agentId);
  return { discoveries: related.discoveries.length, suggestions: related.suggestions.length, suggestionTitle: newestTitle(related.suggestions) };
}

function newestTitle(items: readonly RelatedItem[]): string | null {
  return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.title ?? null;
}

function activity(agentId: string, kind: ActivityKind, createdAt: string, metadata: Record<string, unknown>): AgentActivityRecord {
  return { id: crypto.randomUUID(), agentId, kind, createdAt, metadata };
}
