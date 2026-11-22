import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentsDirectory } from "../components/agents/agents-directory";
import { AgentDetail } from "../components/agents/agent-detail";
import { CreateAgentFlow } from "../components/agents/definitions/create-agent-flow";
import { MyAgentControlRow } from "../components/agents/definitions/my-agent-controls";
import { UserAgentDetail } from "../components/agents/definitions/user-agent-detail";
import { AUTONOMOUS_TRADER, LIVE_AGENTS, TRADE_COPILOT } from "../lib/agents/catalog";
import { ACTIVITY_KINDS } from "../lib/agents/definitions/activity";
import { parseDraft } from "../lib/agents/definitions/draft";
import type { AgentRunWorker } from "../lib/agents/definitions/executor";
import { createAgentOwnerId } from "../lib/agents/definitions/owner-id";
import { SCHEDULE_PRESETS, parseSchedulePreset, scheduleIntervalMs } from "../lib/agents/definitions/schedule";
import {
  createAgent,
  getMyAgentDetail,
  listMyAgentCards,
  pauseAgent,
  requestAgentRun,
  resumeAgent,
  updateAgent,
} from "../lib/agents/definitions/service";
import { createMemoryAgentDefinitionStore } from "../lib/agents/definitions/store";
import { placeholderStrategyCompiler } from "../lib/agents/definitions/strategy";
import { AGENT_TEMPLATES, getTemplate } from "../lib/agents/definitions/templates";
import type { AgentRelatedReader } from "../lib/agents/definitions/types";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const now = new Date("2026-10-05T12:00:00.000Z");
const instructions = "Find Robinhood Chain RWA/tokenized-stock assets showing increasing volume, holder growth, healthy liquidity and unusual wallet accumulation.";
const multiline = "Watch wallet accumulation.\nKeep the second line.";

function html(node: React.ReactElement) {
  return renderToStaticMarkup(node);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

assert.equal(AGENT_TEMPLATES.length, 6);
for (const template of AGENT_TEMPLATES) {
  assert.ok(template.title.length > 0);
  assert.ok(template.description.length > 0);
  assert.ok(template.instructions.length > 0);
  assert.ok(template.signalCategories.length > 0);
  assert.ok(SCHEDULE_PRESETS.some((preset) => preset.id === template.schedulePreset));
  const again = getTemplate(template.id);
  again.strategyConfig.minimumLiquidityUsd = 1;
  assert.notEqual(getTemplate(template.id).strategyConfig.minimumLiquidityUsd, 1);
}
assert.deepEqual(
  AGENT_TEMPLATES.map((template) => template.title),
  ["New Launch Hunter", "Whale Watcher", "Momentum Scout", "RWA Scout", "Pair Hunter", "Custom Agent"],
);
assert.equal(getTemplate("rwa-scout").instructions, instructions);

assert.deepEqual(
  SCHEDULE_PRESETS.map((preset) => preset.label),
  ["every 5 minutes", "every 15 minutes", "hourly", "every 6 hours", "daily"],
);
assert.equal(scheduleIntervalMs("every-5-minutes"), 300_000);
assert.equal(scheduleIntervalMs("every-15-minutes"), 900_000);
assert.equal(scheduleIntervalMs("hourly"), 3_600_000);
assert.equal(scheduleIntervalMs("every-6-hours"), 21_600_000);
assert.equal(scheduleIntervalMs("daily"), 86_400_000);
assert.equal(parseSchedulePreset("every 5 minutes").ok, true);
assert.equal(parseSchedulePreset("*/5 * * * *").ok, false);
assert.equal(parseSchedulePreset("0 * * * *").ok, false);

const rwa = getTemplate("rwa-scout");
const draft = parseDraft({
  templateId: rwa.id,
  name: "Early RWA Hunter",
  instructions: multiline,
  strategyConfig: rwa.strategyConfig,
  schedulePreset: rwa.schedulePreset,
  enabled: true,
  ownerWallet: "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD",
});
assert.equal(draft.ok, true);
if (!draft.ok) throw new Error("draft");
const ready = draft.value;
assert.equal(ready.instructions, multiline);
assert.equal(ready.ownerWallet, "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd");
assert.equal(parseDraft({ ...ready, sql: "select 1" }).ok, false);
assert.equal(parseStrategyBlocked(), false);

async function main() {
const ownerId = createAgentOwnerId();
const store = createMemoryAgentDefinitionStore();
const created = await createAgent(store, { ...ready, ownerId }, { now, id: "agent-1" });
assert.equal(created.instructions, multiline);
assert.equal(created.enabled, true);
assert.equal(created.nextRunAt, "2026-10-05T13:00:00.000Z");
assert.equal(created.lastRunAt, null);
assert.equal(created.ownerWallet, ready.ownerWallet);

const cards = await listMyAgentCards(store, ownerId);
assert.equal(cards.length, 1);
assert.equal(cards[0]?.name, "Early RWA Hunter");
assert.equal(cards[0]?.templateTitle, "RWA Scout");
assert.equal(cards[0]?.stateLabel, "Enabled");
assert.equal(cards[0]?.scheduleLabel, "hourly");
assert.equal(cards[0]?.lastRunLabel, "Never");
assert.equal(cards[0]?.discoveries, 0);
assert.equal(cards[0]?.suggestions, 0);
assert.equal(cards[0]?.latestResult, "No runs yet");

let detail = await getMyAgentDetail(store, ownerId, created.id);
assert.ok(detail);
assert.equal(detail?.instructions, multiline);
assert.equal(detail?.strategyConfig.minimumLiquidityUsd, ready.strategyConfig.minimumLiquidityUsd);
assert.equal(detail?.schedulePreset, ready.schedulePreset);
assert.deepEqual(
  detail?.activity.map((event) => event.label),
  ["Agent created"],
);
assert.equal(detail?.runs.length, 0);

const seen: unknown[] = [];
const worker: AgentRunWorker = {
  async acceptRun(handoff) {
    seen.push(handoff);
  },
};
const run = await requestAgentRun(store, ownerId, created.id, now, worker);
assert.equal(run.status, "requested");
assert.equal(run.completedAt, null);
assert.equal(run.scannedAssets, 0);
assert.equal(run.scannedPools, 0);
assert.equal(run.scannedWallets, 0);
assert.equal(run.signalsGenerated, 0);
assert.equal(run.suggestionsCreated, 0);
assert.equal(run.errorSummary, null);
assert.equal(run.metadata.executed, false);
assert.equal(run.metadata.chainWrite, false);
assert.equal(run.metadata.query, null);
assert.equal(seen.length, 1);
const handoff = seen[0] as { compilation: { query: null } };
assert.equal(handoff.compilation.query, null);

detail = await getMyAgentDetail(store, ownerId, created.id);
assert.deepEqual(detail?.activity.map((event) => event.label).sort(), ["Agent created", "Run started"]);
assert.equal(detail?.latestResult, "Requested");
assert.equal(detail?.runs[0]?.status, "requested");
assert.equal(detail?.runs[0]?.scannedAssetsLabel, "Not recorded");
assert.equal(detail?.runs[0]?.transfersLabel, "Not recorded");
assert.equal(detail?.runs[0]?.completedLabel, "—");
assert.equal(detail?.discoveriesList.length, 0);
assert.equal(detail?.suggestionsList.length, 0);
assert.equal(detail?.proposalsList.length, 0);

const paused = await pauseAgent(store, ownerId, created.id, now);
assert.equal(paused.enabled, false);
assert.equal(paused.nextRunAt, null);
const pausedAgain = await pauseAgent(store, ownerId, created.id, new Date("2026-10-05T12:05:00.000Z"));
assert.equal(pausedAgain.updatedAt, paused.updatedAt);
const resumed = await resumeAgent(store, ownerId, created.id, new Date("2026-10-05T12:10:00.000Z"));
assert.equal(resumed.enabled, true);
assert.equal(resumed.nextRunAt, "2026-10-05T13:10:00.000Z");
await assert.rejects(() => pauseAgent(store, createAgentOwnerId(), created.id, now));

const updated = await updateAgent(
  store,
  ownerId,
  created.id,
  { ...ready, name: "Early RWA Hunter", instructions },
  { now: new Date("2026-10-05T12:20:00.000Z") },
);
assert.equal(updated.instructions, instructions);
detail = await getMyAgentDetail(store, ownerId, created.id);
assert.ok(detail?.activity.some((event) => event.label === "Agent updated"));
assert.equal(detail?.activity.some((event) => event.label === "Run completed"), false);
assert.equal(detail?.activity.some((event) => event.label === "Suggestion created"), false);
assert.equal(detail?.activity.some((event) => event.label === "Proposal created"), false);

const reader: AgentRelatedReader = {
  async read() {
    return {
      discoveries: [],
      suggestions: [{ id: "suggestion-1", title: "Real suggestion", createdAt: "2026-10-05T12:00:00.000Z" }],
      proposals: [],
    };
  },
};
const withRelated = await getMyAgentDetail(store, ownerId, created.id, reader);
assert.equal(withRelated?.suggestions, 1);
assert.equal(withRelated?.suggestionsList[0]?.title, "Real suggestion");
assert.equal(withRelated?.discoveries, 0);

const compilation = placeholderStrategyCompiler.compile({ instructions, strategyConfig: rwa.strategyConfig });
assert.equal(compilation.valid, true);
assert.equal(compilation.query, null);

const directory = html(<AgentsDirectory />);
for (const name of ["Pair Scout", "DYOR Agent", "Pair Builder", "Trade Copilot", "Autonomous Trader"]) {
  assert.ok(directory.includes(name), name);
}
assert.match(directory, /Build agents that watch Robinhood Chain for you/);
assert.match(directory, /Discover markets\. Track wallets\. Create strategies/);
assert.match(directory, /execute stays locked|Execution stays locked|Observe-only/i);
assert.match(directory, /Trade Copilot and Autonomous Trader remain future roadmap items/);
assert.doesNotMatch(directory, /From chain intelligence to PairFi execution/);
assert.doesNotMatch(directory, /Discover\. Research\. Create\. Trade\./);
assert.match(directory, /My Agents/);
assert.match(directory, /Coming Soon/);
assert.match(directory, /Coming Later/);
assert.equal(directory.includes("<button"), false);
assert.equal(TRADE_COPILOT.statusLabel, "Coming Soon");
assert.equal(AUTONOMOUS_TRADER.statusLabel, "Coming Later");
assert.equal(TRADE_COPILOT.canExecute, false);
assert.equal(AUTONOMOUS_TRADER.canExecute, false);
assert.equal(LIVE_AGENTS.length, 3);

const copilot = html(<AgentDetail agent={TRADE_COPILOT} />);
const trader = html(<AgentDetail agent={AUTONOMOUS_TRADER} />);
assert.match(copilot, /Trade Copilot will not trade without user approval/);
assert.match(copilot, /Coming Soon/);
assert.match(trader, /Autonomous Trader is not enabled in PairFi V1/);
assert.match(trader, /Coming Later/);

const mine = await listMyAgentCards(store, ownerId);
const mineMarkup = html(
  <AgentsDirectory
    mine={mine}
    renderControls={(agent) => (
      <MyAgentControlRow id={agent.id} enabled={agent.enabled} onPause={() => undefined} onResume={() => undefined} onRunNow={() => undefined} />
    )}
  />,
);
assert.match(mineMarkup, /Early RWA Hunter/);
assert.match(mineMarkup, /RWA Scout/);
assert.match(mineMarkup, /Enabled/);
assert.match(mineMarkup, /hourly/);
assert.match(mineMarkup, />Open</);
assert.match(mineMarkup, />Run Now</);
assert.match(mineMarkup, />Pause schedule</);
assert.match(mineMarkup, />Edit</);
const runningControls = html(
  <MyAgentControlRow id="agent-1" enabled running onPause={() => undefined} onResume={() => undefined} onRunNow={() => undefined} />,
);
assert.match(runningControls, /Running…/);
assert.match(runningControls, /does not cancel a run that is already in progress/);
assert.match(runningControls, /disabled/);
const pausedControls = html(
  <MyAgentControlRow id="agent-1" enabled={false} onPause={() => undefined} onResume={() => undefined} onRunNow={() => undefined} />,
);
assert.match(pausedControls, />Resume schedule</);
assert.match(pausedControls, /disabled/);
assert.match(mineMarkup, /Discoveries/);
assert.match(mineMarkup, /Suggestions/);
assert.match(mineMarkup, /Latest result/);

const detailMarkup = html(<UserAgentDetail detail={detail!} />);
for (const section of ["Overview", "Instructions", "Strategy", "Schedule", "Recent Runs", "Discoveries", "Suggestions", "Pair Proposals", "Activity"]) {
  assert.match(detailMarkup, new RegExp(section));
}
assert.match(detailMarkup, /No discoveries yet/);
assert.match(detailMarkup, /No pair proposals yet/);
assert.doesNotMatch(detailMarkup, /Run completed|Suggestion created|Proposal created/);
assert.match(detailMarkup, new RegExp(instructions.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

const step1 = html(<CreateAgentFlow />);
for (const title of AGENT_TEMPLATES.map((template) => template.title)) assert.match(step1, new RegExp(title));
assert.match(step1, /Step 1 of 5/);
const step3 = html(
  <CreateAgentFlow
    initialStep={3}
    initial={{ templateId: "rwa-scout", name: "Early RWA Hunter", instructions, strategy: rwa.strategyConfig, schedulePreset: "hourly", enabled: true }}
  />,
);
for (const label of ["Asset category", "Minimum liquidity", "Minimum volume", "Volume growth", "Holder growth", "Wallet accumulation", "Age range", "Pair availability", "PairFi market existence", "Confidence threshold"]) {
  assert.match(step3, new RegExp(label));
}
const step4 = html(
  <CreateAgentFlow
    initialStep={4}
    initial={{ templateId: "rwa-scout", name: "Early RWA Hunter", instructions, strategy: rwa.strategyConfig, schedulePreset: "hourly", enabled: true }}
  />,
);
for (const label of SCHEDULE_PRESETS.map((preset) => preset.label)) assert.match(step4, new RegExp(label));
assert.doesNotMatch(step4, /type="text"|name="cron"|<textarea/);
const step5 = html(
  <CreateAgentFlow
    initialStep={5}
    initial={{ templateId: "rwa-scout", name: "Early RWA Hunter", instructions, strategy: rwa.strategyConfig, schedulePreset: "hourly", enabled: true }}
  />,
);
assert.match(step5, /Early RWA Hunter/);
assert.match(step5, /RWA Scout/);
assert.match(step5, /hourly/);
assert.match(step5, /Enabled/);
assert.match(step5, />Create Agent</);
assert.match(step5, /does not submit a transaction/);

const schema = readFileSync(path.join(root, "prisma/schema.prisma"), "utf8");
for (const model of ["AgentSuggestion", "AgentPairProposal", "WalletObservation", "WalletTokenBalance", "TokenTransfer", "TokenTransferCursor", "HolderSnapshot", "AgentDefinition", "AgentRun", "AgentActivity"]) {
  assert.match(schema, new RegExp(`model ${model} \\{`));
}
const migration = readFileSync(path.join(root, "prisma/migrations/20261005103000_agent_definitions/migration.sql"), "utf8");
const executable = migration
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");
assert.match(executable, /CREATE TABLE "AgentDefinition"/);
assert.match(executable, /CREATE TABLE "AgentRun"/);
assert.doesNotMatch(executable, /DROP TABLE|DROP TYPE/i);

const sourceRoots = ["lib/agents/definitions", "components/agents/definitions", "app/(public)/agents/create", "app/(public)/agents/my"].map((dir) => path.join(root, dir));
const sources = sourceRoots.flatMap((dir) => walk(dir)).filter((file) => /\.(ts|tsx)$/.test(file));
const chainBan = [/writeContract/, /sendTransaction/, /useWriteContract/, /useSendTransaction/, /from ["']viem["']/, /from ["']wagmi["']/, /privateKey/];
for (const file of sources) {
  const source = readFileSync(file, "utf8");
  for (const pattern of chainBan) assert.doesNotMatch(source, pattern, file);
}

assert.deepEqual(ACTIVITY_KINDS.length, 10);
const changed = execSync("git diff --name-only HEAD && git ls-files --others --exclude-standard", { cwd: root, encoding: "utf8" })
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);
// agent-detail stays frozen; catalog may change for observe-only Discovery CTAs / deferred Copilot copy.
for (const file of ["components/agents/agent-detail.tsx"]) {
  assert.equal(changed.includes(file), false, file);
}
if (changed.includes("lib/agents/catalog.ts")) {
  const catalog = readFileSync(path.join(root, "lib/agents/catalog.ts"), "utf8");
  assert.match(catalog, /canExecute:\s*false/);
  assert.match(catalog, /status:\s*"coming-soon"/);
  assert.match(catalog, /status:\s*"coming-later"/);
  assert.match(catalog, /href: "\/discovery"/);
  assert.match(catalog, /href: "\/creator"/);
}
const forbidden = /^(contracts\/|components\/trading-panel|components\/wallet-button|hooks\/use-transaction|lib\/chain)/;
for (const file of changed) assert.doesNotMatch(file, forbidden, file);

console.log("agent definitions UI: ok");
}

main();

function parseStrategyBlocked() {
  const parsed = parseDraft({
    templateId: "custom",
    name: "Custom",
    instructions: "Watch markets.",
    strategyConfig: { ...getTemplate("custom").strategyConfig, sql: "select 1" },
    schedulePreset: "daily",
    enabled: false,
  });
  return parsed.ok;
}
