/**
 * Offline owner-feedback checks. No database connection.
 * Run: node --import tsx scripts/validate-agent-feedback-v0.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { createAgentOwnerId } from "../lib/agents/definitions/owner-id";
import { getMyAgentDetail, createAgent } from "../lib/agents/definitions/service";
import { createMemoryAgentDefinitionStore } from "../lib/agents/definitions/store";
import { getTemplate } from "../lib/agents/definitions/templates";
import {
  FEEDBACK_MARK_CAP,
  FEEDBACK_PRIVACY_COPY,
  applyFeedbackAction,
  emptyOwnerFeedback,
  feedbackActivityId,
  inboxSuggestionPairs,
  indexLogicVersions,
  indexOwnerFeedback,
  recordOwnerFeedback,
  type OwnerFeedback,
} from "../lib/agents/feedback";
import type { AgentSuggestion } from "../lib/agents/live/types";
import { persistSuggestionNotification } from "../lib/agents/runtime/notifications";
import { readBackendNotifications } from "../lib/terminal/notifications";
import { authenticatedOwnerId } from "../lib/auth/privy-session";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const now = new Date("2026-11-15T12:00:00.000Z");
const ownerA = authenticatedOwnerId("did:privy:feedback-a");
const ownerB = authenticatedOwnerId("did:privy:feedback-b");

type ActivityRow = {
  id: string;
  agentId: string;
  kind: string;
  summary: string;
  payload: unknown;
  metadata: unknown;
};

function suggestion(id: string, agentId: string, version?: string): AgentSuggestion {
  return {
    id,
    agentType: "DYOR",
    baseToken: "0x" + "1".repeat(40),
    baseSymbol: "BASE",
    quoteAsset: "0x" + "2".repeat(40),
    quoteSymbol: "QUOTE",
    category: "other",
    score: 80,
    confidence: 80,
    confidenceLabel: "high",
    rationale: ["Fixture"],
    signalData: version ? { agentLogicVersion: version } : {},
    status: "SUGGESTED",
    eligibility: "Not eligible yet",
    eligibilityReason: null,
    creator: "0x" + "3".repeat(40),
    pairId: null,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 86_400_000).toISOString(),
    suggestedAction: "OPPORTUNITY",
    definitionId: agentId,
    subjectKind: "TOKEN",
    subjectRef: "0x" + "1".repeat(40),
  };
}

async function main() {
  let doc = emptyOwnerFeedback();
  for (let index = 0; index < FEEDBACK_MARK_CAP + 1; index += 1) {
    const applied = applyFeedbackAction(doc, "useful", `mark-${index}`, null);
    assert.equal(applied.ok, true);
    if (applied.ok) doc = applied.feedback;
  }
  assert.equal(Object.keys(doc.marks).length, FEEDBACK_MARK_CAP);
  assert.equal(doc.marks["mark-0"], undefined);
  assert.equal(doc.marks[`mark-${FEEDBACK_MARK_CAP}`], "useful");
  const replaced = applyFeedbackAction(doc, "not_useful", `mark-${FEEDBACK_MARK_CAP}`, null);
  assert.equal(replaced.ok, true);
  if (replaced.ok) assert.equal(replaced.feedback.marks[`mark-${FEEDBACK_MARK_CAP}`], "not_useful");

  const agents = new Map<string, { id: string; ownerId: string; name: string }>([
    ["agent-a", { id: "agent-a", ownerId: ownerA, name: "Pool" }],
    ["agent-b", { id: "agent-b", ownerId: ownerA, name: "Other" }],
  ]);
  const suggestions = new Map<string, AgentSuggestion>([
    ["s-pool", suggestion("s-pool", "agent-a", "pool-watcher.v1")],
    ["s-launch", suggestion("s-launch", "agent-a", "new-launch-filter.v1")],
    ["s-plain", suggestion("s-plain", "agent-a")],
    ["s-other", suggestion("s-other", "agent-b", "pool-watcher.v1")],
  ]);
  const activities = new Map<string, ActivityRow>();
  const notifications: { id: string; agentId: string; suggestionId: string }[] = [];
  let emails = 0;
  const db = {
    agentDefinition: {
      findUnique: async ({ where }: { where: { id: string } }) => agents.get(where.id) ?? null,
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => {
        const row = agents.get(where.id);
        return row && row.ownerId === where.ownerId ? row : null;
      },
    },
    agentSuggestion: {
      findUnique: async ({ where }: { where: { id: string } }) => suggestions.get(where.id) ?? null,
    },
    agentActivity: {
      findUnique: async ({ where }: { where: { id: string } }) => activities.get(where.id) ?? null,
      upsert: async ({ where, create, update }: { where: { id: string }; create: ActivityRow; update: Partial<ActivityRow> }) => {
        const existing = activities.get(where.id);
        if (!existing) activities.set(where.id, { ...create });
        else Object.assign(existing, update);
        return activities.get(where.id);
      },
    },
    agentNotification: {
      createMany: async ({ data }: { data: { id: string; agentId: string; suggestionId: string } }) => {
        notifications.push(data);
        return { count: 1 };
      },
    },
    agentNotificationPreference: { findUnique: async () => null },
    agentEmailDelivery: { createMany: async () => { emails += 1; return { count: 1 }; } },
  } as unknown as AgentsDatabase;
  setAgentsDatabaseForTests(db);
  try {
    const useful = await recordOwnerFeedback(ownerA, "agent-a", { suggestionId: "s-pool", action: "useful" });
    assert.equal(useful.status, 200);
    assert.equal(useful.status === 200 && "ownerFeedback" in useful.body ? useful.body.ownerFeedback.marks["s-pool"] : null, "useful");
    const notUseful = await recordOwnerFeedback(ownerA, "agent-a", { suggestionId: "s-pool", action: "not_useful" });
    assert.equal(notUseful.status, 200);
    const saved = notUseful.status === 200 && "ownerFeedback" in notUseful.body ? notUseful.body.ownerFeedback : null;
    assert.equal(saved?.marks["s-pool"], "not_useful");
    assert.equal(activities.size, 1);
    const foreign = await recordOwnerFeedback(ownerB, "agent-a", { suggestionId: "s-pool", action: "useful" });
    assert.equal(foreign.status, 404);
    assert.equal(saved?.marks["s-pool"], "not_useful");
    const wrongAgent = await recordOwnerFeedback(ownerA, "agent-a", { suggestionId: "s-other", action: "useful" });
    assert.equal(wrongAgent.status, 404);

    await persistSuggestionNotification(db, suggestions.get("s-pool")!);
    assert.equal(notifications.length, 1);
    assert.equal(emails, 0);

    const mutedSignal = await recordOwnerFeedback(ownerA, "agent-a", { suggestionId: "s-pool", action: "mute_signal" });
    assert.equal(mutedSignal.status, 200);
    const signalDoc = mutedSignal.status === 200 && "ownerFeedback" in mutedSignal.body ? mutedSignal.body.ownerFeedback : null;
    assert.deepEqual(signalDoc?.mutedLogicVersions, ["pool-watcher.v1"]);
    const repeatPool = suggestion("s-pool-2", "agent-a", "pool-watcher.v1");
    suggestions.set(repeatPool.id, repeatPool);
    await persistSuggestionNotification(db, repeatPool);
    assert.equal(notifications.length, 1, "muted logic version does not notify again");
    await persistSuggestionNotification(db, suggestions.get("s-launch")!);
    assert.equal(notifications.length, 2, "a different logic version still notifies");
    await persistSuggestionNotification(db, suggestions.get("s-other")!);
    assert.equal(notifications.length, 3, "the same logic version on another agent still notifies");

    const mutedAgent = await recordOwnerFeedback(ownerA, "agent-a", { suggestionId: "s-plain", action: "mute_agent" });
    assert.equal(mutedAgent.status, 200);
    const plainRepeat = suggestion("s-plain-2", "agent-a");
    suggestions.set(plainRepeat.id, plainRepeat);
    await persistSuggestionNotification(db, plainRepeat);
    await persistSuggestionNotification(db, suggestion("s-launch-2", "agent-a", "new-launch-filter.v1"));
    assert.equal(notifications.length, 3, "mute-this-agent blocks later qualifying notifications");
    await persistSuggestionNotification(db, suggestion("s-other-2", "agent-b", "new-launch-filter.v1"));
    assert.equal(notifications.at(-1)?.suggestionId, "s-other-2");
    assert.equal(emails, 0);

    const stored = activities.get(feedbackActivityId("agent-a"))?.metadata as OwnerFeedback;
    assert.equal(stored.record, "owner-feedback");
    assert.equal(stored.muteAgent, true);
    assert.equal(stored.marks["s-pool"], "not_useful");
  } finally {
    setAgentsDatabaseForTests(null);
  }

  const store = createMemoryAgentDefinitionStore();
  const ownerId = createAgentOwnerId();
  const template = getTemplate("rwa-scout");
  const created = await createAgent(store, {
    ownerId,
    templateId: template.id,
    name: "Feedback activity",
    instructions: template.instructions,
    strategyConfig: template.strategyConfig,
    schedulePreset: template.schedulePreset,
    enabled: true,
    ownerWallet: null,
  }, { now, id: "agent-feed" });
  await store.insertActivity({
    id: feedbackActivityId(created.id),
    agentId: created.id,
    kind: "AGENT_UPDATED",
    createdAt: now.toISOString(),
    metadata: { record: "owner-feedback", marks: {}, muteAgent: true, mutedLogicVersions: ["pool-watcher.v1"] },
  });
  const detail = await getMyAgentDetail(store, ownerId, created.id);
  assert.deepEqual(detail?.activity.map((event) => event.label), ["Agent created"]);
  assert.equal(detail?.ownerFeedback.muteAgent, false);

  for (const file of ["lib/agents/feedback.ts", "lib/agents/feedback-model.ts", "app/api/agents/my/[id]/feedback/route.ts"]) {
    const source = readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(source, /pairfi_discovery|discovery\.watchlist|lib\/discovery|pairfi\.discovery/);
  }
  assert.match(readFileSync(path.join(root, "lib/agents/feedback-model.ts"), "utf8"), new RegExp(FEEDBACK_PRIVACY_COPY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(readFileSync(path.join(root, "lib/agents/feedback-model.ts"), "utf8"), /lib\/agents\/db|@\/lib\/agents\/db/);
  for (const file of [
    "components/agents/definitions/suggestion-feedback.tsx",
    "components/terminal/notifications-inbox.tsx",
  ]) {
    const source = readFileSync(path.join(root, file), "utf8");
    assert.match(source, /FEEDBACK_PRIVACY_COPY/);
    assert.match(source, /feedback-model/);
    assert.doesNotMatch(source, /from ["']@\/lib\/agents\/feedback["']/);
    assert.match(source, /data-feedback-privacy/);
  }
  const inbox = readFileSync(path.join(root, "components/terminal/notifications-inbox.tsx"), "utf8");
  assert.match(inbox, /logicVersion=\{item\.logicVersion\}/);
  assert.match(inbox, /feedback=\{feedbackByAgent\?\.\[item\.agentId\]\}/);
  const inboxPage = readFileSync(path.join(root, "app/(public)/agents/notifications/page.tsx"), "utf8");
  assert.match(inboxPage, /indexLogicVersions/);
  assert.match(inboxPage, /indexOwnerFeedback/);
  assert.match(inboxPage, /feedbackByAgent=\{loaded\.feedbackByAgent\}/);
  const result = readFileSync(path.join(root, "components/agents/definitions/user-agent-detail.tsx"), "utf8");
  assert.match(result, /logicVersion=\{knownLogicVersion\(item\.evidence\)\}/);

  const records = [
    { id: "n-pool", agentId: "agent-a", suggestionId: "s-pool", market: "BASE/QUOTE", score: 80, summary: "Pool", deepLink: "/agents/my/agent-a", createdAt: now.toISOString() },
    { id: "n-launch", agentId: "agent-a", suggestionId: "s-launch", market: "BASE/QUOTE", score: 80, summary: "Launch", deepLink: "/agents/my/agent-a", createdAt: now.toISOString(), agentLogicVersion: "pool-watcher.v1" },
    { id: "n-plain", agentId: "agent-a", suggestionId: "s-plain", market: "BASE/QUOTE", score: 80, summary: "Plain", deepLink: "/agents/my/agent-a", createdAt: now.toISOString(), agentLogicVersion: "custom.v9" },
    { id: "n-other", agentId: "agent-b", suggestionId: "s-other", market: "BASE/QUOTE", score: 80, summary: "Other", deepLink: "/agents/my/agent-b", createdAt: now.toISOString() },
  ];
  const pairs = inboxSuggestionPairs(records);
  assert.deepEqual(pairs.map((pair) => pair.suggestionId), ["s-pool", "s-launch", "s-plain", "s-other"]);
  const versions = indexLogicVersions(pairs, [
    { id: "s-pool", definitionId: "agent-a", signalData: { agentLogicVersion: "pool-watcher.v1" } },
    { id: "s-launch", definitionId: "agent-a", signalData: { agentLogicVersion: "new-launch-filter.v1" } },
    { id: "s-plain", definitionId: "agent-a", signalData: {} },
    { id: "s-other", definitionId: "agent-a", signalData: { agentLogicVersion: "pool-watcher.v1" } },
  ]);
  assert.equal(versions.get("s-pool"), "pool-watcher.v1");
  assert.equal(versions.get("s-launch"), "new-launch-filter.v1");
  assert.equal(versions.get("s-plain"), null);
  assert.equal(versions.get("s-other"), null, "a suggestion for another agent does not expose mute-this-signal");
  const rows = readBackendNotifications(records, [
    { id: "agent-a", name: "Pool" },
    { id: "agent-b", name: "Other" },
  ], versions);
  assert.deepEqual(rows.map((row) => row.logicVersion), ["pool-watcher.v1", "new-launch-filter.v1", null, null]);
  const stamped = readBackendNotifications([
    { id: "n-stamped", agentId: "agent-a", suggestionId: "s-stamped", agentLogicVersion: "new-launch-filter.v1", market: "BASE/QUOTE", score: 80, summary: "Stamped", deepLink: "/agents/my/agent-a", createdAt: now.toISOString() },
  ], [{ id: "agent-a", name: "Pool" }]);
  assert.equal(stamped[0]?.logicVersion, "new-launch-filter.v1");
  const marketDeep = readBackendNotifications([
    {
      id: "n-market",
      agentId: "agent-a",
      suggestionId: "s-market",
      market: "BASE/QUOTE",
      score: 81,
      summary: "Market deep link",
      deepLink: "/discovery/markets/4663/uniswap-v3/0x1111111111111111111111111111111111111111",
      createdAt: now.toISOString(),
    },
  ], [{ id: "agent-a", name: "Pool", marketHref: null }]);
  assert.equal(
    marketDeep[0]?.marketHref,
    "/discovery/markets/4663/uniswap-v3/0x1111111111111111111111111111111111111111",
    "inbox Open market must use finding deepLink when it is a Discovery market path",
  );
  const fromSuggestionMap = readBackendNotifications([
    {
      id: "n-map",
      agentId: "agent-a",
      suggestionId: "s-map",
      market: "BASE/QUOTE",
      score: 82,
      summary: "Suggestion map",
      deepLink: "/agents/my/agent-a?suggestion=s-map",
      createdAt: now.toISOString(),
    },
  ], [{ id: "agent-a", name: "Pool" }], undefined, new Map([
    ["s-map", "/discovery/markets/4663/uniswap-v2/0x2222222222222222222222222222222222222222"],
  ]));
  assert.equal(
    fromSuggestionMap[0]?.marketHref,
    "/discovery/markets/4663/uniswap-v2/0x2222222222222222222222222222222222222222",
    "inbox Open market must prefer suggestion evidence over missing agent scope",
  );
  const feedback = indexOwnerFeedback(["agent-a", "agent-missing"], [{
    agentId: "agent-a",
    metadata: { record: "owner-feedback", marks: { "s-pool": "useful" }, muteAgent: false, mutedLogicVersions: ["pool-watcher.v1"] },
  }]);
  assert.deepEqual(feedback["agent-a"]?.mutedLogicVersions, ["pool-watcher.v1"]);
  assert.equal(feedback["agent-a"]?.marks["s-pool"], "useful");
  assert.equal(feedback["agent-missing"]?.muteAgent, false);
  assert.equal(Object.keys(feedback["agent-missing"]?.marks ?? {}).length, 0);

  console.log("PASS owner feedback persist, mute gating, activity hide, privacy copy, inbox signal mute, no discovery access");
}

void main();
