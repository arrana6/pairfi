/**
 * DEXOMO agents and scanners: capability, create-seed, honest status, and secret-free reports.
 * Fixture env only. No database socket, no worker start, no chain write.
 *
 * Run: node --import tsx scripts/validate-dexomo-scanners.tsx
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentsDirectory } from "../components/agents/agents-directory";
import { ScannerStatusPanel } from "../components/agents/scanner-status";
import {
  CREATE_DRAFT_STORAGE_KEY,
  clearCreateDraft,
  parseCreateDraftRecord,
  readCreateDraft,
  readCreateDraftSnapshot,
  writeCreateDraft,
} from "../lib/agents/create-draft-store";
import {
  attachedMarketSnapshotFromPayload,
  loadAttachedMarketSnapshot,
  marketRefFromAgentHref,
} from "../lib/agents/attached-market-read";
import { AttachedMarketSnapshotPanel } from "../components/agents/attached-market-snapshot";
import { DiscoveryCatalogPreviewPanel } from "../components/agents/discovery-catalog-preview";
import {
  discoveryCatalogPreviewFromPayload,
  loadDiscoveryCatalogPreview,
} from "../lib/agents/discovery-catalog-read";
import { attachedHrefFromCreateSeed, seedFromCreateQuery } from "../lib/agents/create-seed";
import { parseDraft, parseTemplateId } from "../lib/agents/definitions/draft";
import { getTemplate } from "../lib/agents/definitions/templates";
import {
  SCANNER_IDS,
  reportAllScannerStatuses,
  reportScannerStatus,
  agentsPersistenceMode,
  agentsPersistenceNotice,
  scannerIdFromCreateTemplate,
  scannerStatusContainsSecret,
  scannerStatusForCreateTemplate,
  validateScannerRuntimeConfig,
} from "../lib/agents/scanner-capability";
import { parseMarketScope } from "../lib/terminal/market-scope";
import { visibleAgentError } from "../lib/agents/visible-error";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const asset = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const quote = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const pool = "0x3333333333333333333333333333333333333333";
const marketKey = `4663:uniswap-v3:${pool}`;

function html(node: React.ReactElement) {
  return renderToStaticMarkup(node);
}

assert.deepEqual([...SCANNER_IDS], [
  "pair-scout",
  "dyor",
  "rwa-scout",
  "whale-watcher",
  "pair-hunter",
  "new-launch-hunter",
  "momentum-scout",
  "pool-watcher",
]);

const poolTemplate = parseTemplateId("pool-watcher");
assert.equal(poolTemplate.ok, true);
assert.equal(poolTemplate.ok ? poolTemplate.value : null, "momentum-scout");
const launchTemplate = parseTemplateId("new-launch-filter");
assert.equal(launchTemplate.ok, true);
assert.equal(launchTemplate.ok ? launchTemplate.value : null, "new-launch-hunter");
assert.equal(parseTemplateId("not-a-template").ok, false);

const poolSeed = seedFromCreateQuery({
  template: "pool-watcher",
  marketKey,
  asset,
  quote,
  pair: "AAA/BBB",
  window: "24h",
});
assert.ok(poolSeed);
assert.equal(poolSeed.templateId, "momentum-scout");
assert.equal(poolSeed.name, "Pool Watcher");
assert.equal(parseMarketScope(poolSeed.instructions)?.href, `/discovery/markets/4663/uniswap-v3/${pool}`);
assert.equal(attachedHrefFromCreateSeed(poolSeed), `/discovery/markets/4663/uniswap-v3/${pool}`);

const launchSeed = seedFromCreateQuery({
  template: "new-launch-filter",
  marketKey,
  asset,
  quote,
  pair: "AAA/BBB",
});
assert.ok(launchSeed);
assert.equal(launchSeed.templateId, "new-launch-hunter");
assert.equal(parseMarketScope(launchSeed.instructions)?.window, "24h");

const hunterSeed = seedFromCreateQuery({
  template: "whale-watcher",
  marketKey,
  asset,
  quote,
  pair: "AAA/BBB",
});
assert.ok(hunterSeed);
assert.equal(hunterSeed.templateId, "whale-watcher");
assert.equal(parseMarketScope(hunterSeed.instructions)?.asset, asset);

const dropped = seedFromCreateQuery({
  template: "rwa-scout",
  marketKey,
  asset,
  quote,
});
assert.ok(dropped);
assert.equal(parseMarketScope(dropped.instructions), null);
assert.equal(attachedHrefFromCreateSeed(dropped), null);
assert.match(dropped.notice ?? "", /not attached/);

const refusedWindow = seedFromCreateQuery({
  template: "whale-watcher",
  marketKey,
  asset,
  quote,
  pair: "AAA/BBB",
  window: "5m",
});
assert.ok(refusedWindow);
assert.equal(parseMarketScope(refusedWindow.instructions), null);
assert.match(refusedWindow.notice ?? "", /not attached|not measured|window/i);

assert.equal(seedFromCreateQuery({ template: "unknown" }), undefined);
assert.equal(seedFromCreateQuery({}), undefined);

const aliasDraft = parseDraft({
  templateId: "pool-watcher",
  name: "Pool Watcher",
  instructions: getTemplate("momentum-scout").instructions,
  strategyConfig: getTemplate("momentum-scout").strategyConfig,
  schedulePreset: "every-5-minutes",
  enabled: true,
});
assert.equal(aliasDraft.ok, true);
assert.equal(aliasDraft.ok ? aliasDraft.value.templateId : null, "momentum-scout");

const emptyEnv = {
  PAIRFI_AGENTS_API_TOKEN: "super-secret-agents-token-value-32chars",
  PAIRFI_NATIVE_API_TOKEN: "super-secret-native-token-value-32chars",
  PAIRFI_DISCOVERY_API_TOKEN: "super-secret-discovery-token-value",
  PAIRFI_DISCOVERY_API_URL: "https://discovery.example.invalid",
  AGENTS_DATABASE_URL: "postgresql://agents:secret@127.0.0.1:5432/pairfi_agents",
  DISCOVERY_DATABASE_URL: "postgresql://discovery:secret@127.0.0.1:5432/pairfi_discovery",
};
const missing = validateScannerRuntimeConfig({});
assert.equal(missing.ok, false);
assert.ok(missing.issues.length > 0);
assert.equal(missing.config.agentsApiConfigured, false);
assert.equal(missing.config.nativeCatalogConfigured, false);
assert.equal(missing.config.discoveryConfigured, false);
assert.ok(missing.issues.some((issue) => /Discovery read source/.test(issue)));
assert.equal(visibleAgentError("Pair Scout is unavailable.", "fallback"), "Pair Scout is unavailable.");
assert.equal(visibleAgentError("postgresql://secret", "Pair Scout is unavailable."), "Pair Scout is unavailable.");
assert.equal(visibleAgentError("Bearer abcdefghijklmnop", "DYOR is unavailable."), "DYOR is unavailable.");
assert.match(read("components/agents/live/pair-scout-panel.tsx"), /readAgentErrorResponse/);
assert.match(read("components/agents/live/dyor-panel.tsx"), /readAgentErrorResponse/);
assert.match(read("components/agents/live/pair-scout-panel.tsx"), /No suggestions are invented/);

const unsigned = reportAllScannerStatuses({ env: {}, signedIn: false });
assert.equal(unsigned.length, 8);
assert.equal(reportScannerStatus("pair-scout", { config: missing.config, signedIn: false }).availability, "unavailable");
assert.equal(reportScannerStatus("dyor", { config: missing.config, signedIn: false }).availability, "unavailable");
for (const id of ["rwa-scout", "whale-watcher", "pair-hunter", "new-launch-hunter", "momentum-scout", "pool-watcher"] as const) {
  assert.equal(reportScannerStatus(id, { config: missing.config, signedIn: false }).availability, "auth-required");
  assert.equal(reportScannerStatus(id, { config: missing.config, signedIn: true }).availability, "worker-required");
}

const configured = validateScannerRuntimeConfig({
  PAIRFI_NATIVE_API_URL: "http://127.0.0.1:4173",
  PAIRFI_NATIVE_API_TOKEN: "n".repeat(32),
  PAIRFI_AGENTS_API_URL: "http://127.0.0.1:4174",
  PAIRFI_AGENTS_API_TOKEN: "a".repeat(32),
  AGENTS_DATABASE_URL: "postgresql://agents@127.0.0.1:5432/pairfi_agents",
  DISCOVERY_DATABASE_URL: "postgresql://discovery@127.0.0.1:5432/pairfi_discovery",
});
assert.equal(configured.config.nativeCatalogConfigured, true);
assert.equal(configured.config.agentsApiConfigured, true);
assert.equal(configured.config.discoveryConfigured, true);
assert.equal(configured.ok, true);
assert.equal(reportScannerStatus("pair-scout", { config: configured.config, signedIn: false }).availability, "ready");
assert.equal(reportScannerStatus("dyor", { config: configured.config, signedIn: false }).availability, "ready");
const nativeWithoutStorage = validateScannerRuntimeConfig({
  PAIRFI_NATIVE_API_URL: "http://127.0.0.1:4173",
  PAIRFI_NATIVE_API_TOKEN: "n".repeat(32),
});
assert.equal(nativeWithoutStorage.config.nativeCatalogConfigured, true);
assert.equal(nativeWithoutStorage.config.agentsDatabaseConfigured, false);
assert.equal(reportScannerStatus("pair-scout", { config: nativeWithoutStorage.config, signedIn: false }).availability, "unavailable");
assert.match(reportScannerStatus("pair-scout", { config: nativeWithoutStorage.config, signedIn: false }).detail, /agents storage is not configured/);
assert.doesNotMatch(reportScannerStatus("pair-scout", { config: nativeWithoutStorage.config, signedIn: false }).detail, /postgresql|AGENTS_DATABASE_URL/);
assert.equal(reportScannerStatus("pair-scout", {
  config: { nativeCatalogConfigured: true, agentsApiConfigured: false, agentsDatabaseConfigured: true, discoveryConfigured: false, hostedPreview: true },
  signedIn: false,
}).availability, "unavailable");
assert.match(
  reportScannerStatus("whale-watcher", { config: missing.config, signedIn: true }).detail,
  /Discovery reads are not configured/,
);
assert.doesNotMatch(
  reportScannerStatus("whale-watcher", { config: configured.config, signedIn: true }).detail,
  /Discovery reads are not configured/,
);
const hostedDiscoveryDbOnly = validateScannerRuntimeConfig({
  VERCEL: "1",
  DISCOVERY_DATABASE_URL: "postgresql://discovery@127.0.0.1:5432/pairfi_discovery",
});
assert.equal(hostedDiscoveryDbOnly.config.discoveryConfigured, false);
const hostedDiscoveryApi = validateScannerRuntimeConfig({
  VERCEL: "1",
  PAIRFI_DISCOVERY_API_URL: "https://discovery.example.invalid",
  PAIRFI_DISCOVERY_API_TOKEN: "d".repeat(32),
});
assert.equal(hostedDiscoveryApi.config.discoveryConfigured, true);

for (const report of [...unsigned, ...reportAllScannerStatuses({ env: emptyEnv, signedIn: true })]) {
  assert.equal(scannerStatusContainsSecret(report, emptyEnv), false);
  assert.doesNotMatch(JSON.stringify(report), /super-secret|postgresql:\/\//);
  assert.equal(report.readOnly, true);
  assert.equal(report.canExecute, false);
}

const hosted = reportScannerStatus("rwa-scout", {
  config: { nativeCatalogConfigured: false, agentsApiConfigured: false, agentsDatabaseConfigured: false, discoveryConfigured: false, hostedPreview: true },
  signedIn: true,
});
assert.equal(hosted.availability, "unavailable");

const panel = html(<ScannerStatusPanel reports={unsigned} />);
for (const name of ["Pair Scout", "DYOR", "RWA Scout", "Whale Watcher", "Pair Hunter", "New Launch Hunter", "Momentum Scout", "Pool Watcher"]) {
  assert.match(panel, new RegExp(name));
}
assert.match(panel, /does not start that worker/);
assert.match(panel, /Unavailable/);
assert.match(panel, /Sign in required/);
assert.doesNotMatch(panel, /writeContract|sendTransaction|privateKey/);

const directory = html(
  <AgentsDirectory scanners={unsigned} />,
);
assert.match(directory, /data-scanner-status="panel"/);
assert.match(directory, /New Launch Hunter/);
assert.match(directory, /Momentum Scout/);
assert.match(directory, /Pool Watcher/);
assert.match(directory, /RWA Scout/);
assert.match(directory, /Whale Watcher/);
assert.match(directory, /Pair Hunter/);
assert.match(directory, /does not start that worker/);
assert.match(directory, /data-hunter-status="whale-watcher"/);
assert.match(directory, /Sign in required/);
assert.doesNotMatch(directory, /continuously observe/);
assert.equal(scannerIdFromCreateTemplate("pool-watcher"), "pool-watcher");
assert.equal(scannerIdFromCreateTemplate("new-launch-filter"), "new-launch-hunter");
assert.equal(scannerIdFromCreateTemplate("custom"), null);
assert.equal(scannerStatusForCreateTemplate("whale-watcher", { config: missing.config, signedIn: false })?.availability, "auth-required");
assert.equal(agentsPersistenceMode({}), "local-memory");
assert.match(agentsPersistenceNotice("local-memory") ?? "", /process memory/);
assert.equal(agentsPersistenceMode({ VERCEL: "1" }), "unavailable");
assert.equal(agentsPersistenceMode({ AGENTS_DATABASE_URL: "postgresql://agents@127.0.0.1:5432/pairfi_agents" }), "local-database");
assert.equal(agentsPersistenceNotice("local-database"), null);
assert.equal(agentsPersistenceNotice("remote-api"), null);
const hostedDirectory = html(
  <AgentsDirectory scanners={reportAllScannerStatuses({
    config: { nativeCatalogConfigured: false, agentsApiConfigured: false, agentsDatabaseConfigured: false, discoveryConfigured: false, hostedPreview: true },
    signedIn: false,
  })} />,
);
assert.match(hostedDirectory, /data-hunter-status="rwa-scout"/);
assert.match(hostedDirectory, /Unavailable/);

const createPage = read("app/(public)/agents/create/page.tsx");
assert.match(createPage, /seedFromCreateQuery/);
assert.match(createPage, /marketKey|searchParams/);
assert.match(createPage, /loadAttachedMarketSnapshot/);
assert.match(createPage, /attachedHrefFromCreateSeed/);
assert.match(createPage, /scannerStatusForCreateTemplate/);
assert.match(createPage, /ScannerStatusPanel/);
assert.match(createPage, /agentsPersistenceNotice/);
assert.match(read("app/(public)/agents/page.tsx"), /agentsPersistenceNotice/);
assert.match(read("components/agents/definitions/my-agents.tsx"), /persistenceNotice/);
assert.match(read("components/agents/definitions/create-agent-flow.tsx"), /persistenceNotice/);
assert.match(read("components/agents/definitions/create-agent-flow.tsx"), /AttachedMarketSnapshotPanel/);
assert.match(read("lib/agents/create-seed.ts"), /marketKey/);
assert.match(read("app/(public)/agents/page.tsx"), /reportAllScannerStatuses/);
assert.match(read("app/(public)/agents/page.tsx"), /loadDiscoveryCatalogPreview/);
assert.doesNotMatch(read("lib/agents/discovery-catalog-read.ts"), /prisma|DISCOVERY_DATABASE_URL|startAgentWorker/);
assert.match(read("lib/agents/observations/discovery-port.ts"), /agentDiscoveryMarketRead/);
assert.match(read("lib/agents/observations/discovery-port.ts"), /agentDiscoveryHistoryMode/);
assert.match(read("lib/agents/observations/catalog.ts"), /agentDiscoveryMarketRead/);
assert.match(read("lib/agents/observations/index.ts"), /agentDiscoveryHistoryMode/);
assert.match(read("lib/agents/strategy/chain-provider.ts"), /agentDiscoveryHistoryMode/);
assert.doesNotMatch(read("lib/agents/observations/index.ts"), /discovery: \"http\"/);
assert.doesNotMatch(read("lib/agents/strategy/chain-provider.ts"), /discovery: \"http\"/);
assert.doesNotMatch(read("lib/agents/observations/discovery-port.ts"), /from \"@\/lib\/discovery\/prisma\"|from \"@prisma\/client\"/);
assert.doesNotMatch(read("lib/agents/scanner-capability.ts"), /startAgentWorker|agents:worker/);
assert.doesNotMatch(read("components/agents/scanner-status.tsx"), /writeContract|sendTransaction/);

const myAgents = read("components/agents/definitions/my-agents.tsx");
assert.match(myAgents, /Waiting for the agents worker/);
assert.match(read("components/agents/definitions/user-agent-detail.tsx"), /Waiting for the agents worker/);
assert.match(read("components/agents/definitions/create-agent-flow.tsx"), /readCreateDraft/);

const memory = new Map<string, string>();
const storage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memory.set(key, value);
  },
  removeItem: (key: string) => {
    memory.delete(key);
  },
};
const rwa = getTemplate("rwa-scout");
assert.equal(
  writeCreateDraft(storage, {
    version: 1,
    step: 3,
    templateId: "rwa-scout",
    name: "Early RWA Hunter",
    instructions: rwa.instructions,
    strategy: rwa.strategyConfig,
    schedulePreset: rwa.schedulePreset,
    enabled: true,
  }),
  true,
);
const restored = readCreateDraft(storage);
assert.equal(restored?.templateId, "rwa-scout");
assert.equal(restored?.step, 3);
assert.equal(readCreateDraftSnapshot(storage)?.templateId, "rwa-scout");
assert.equal(readCreateDraftSnapshot(storage), readCreateDraftSnapshot(storage));
assert.equal(writeCreateDraft(storage, { version: 1, step: 3, templateId: "rwa-scout", name: "", instructions: rwa.instructions, strategy: rwa.strategyConfig, schedulePreset: rwa.schedulePreset, enabled: true }), false);
assert.equal(parseCreateDraftRecord({ version: 1, step: 9, templateId: "rwa-scout" }), null);
memory.set(CREATE_DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, step: 2, templateId: "rwa-scout", name: "x", instructions: "postgresql://secret", strategy: rwa.strategyConfig, schedulePreset: "hourly", enabled: true }));
assert.equal(readCreateDraft(storage), null);
assert.equal(
  writeCreateDraft(storage, {
    version: 1,
    step: 2,
    templateId: "rwa-scout",
    name: "Early RWA Hunter",
    instructions: `${rwa.instructions}\nprivateKey=0x${"ab".repeat(32)}`,
    strategy: rwa.strategyConfig,
    schedulePreset: rwa.schedulePreset,
    enabled: true,
  }),
  false,
);
assert.equal(
  parseCreateDraftRecord({
    version: 1,
    step: 2,
    templateId: "rwa-scout",
    name: "Early RWA Hunter",
    instructions: `${rwa.instructions}\nprivate_key leaked`,
    strategy: rwa.strategyConfig,
    schedulePreset: rwa.schedulePreset,
    enabled: true,
  }),
  null,
);
assert.equal(
  parseCreateDraftRecord({
    version: 1,
    step: 2,
    templateId: "rwa-scout",
    name: "Early RWA Hunter",
    instructions: `${rwa.instructions}\nprivate key leaked`,
    strategy: rwa.strategyConfig,
    schedulePreset: rwa.schedulePreset,
    enabled: true,
  }),
  null,
);
assert.doesNotMatch(read("lib/agents/create-draft-store.ts"), /privateKey/);
assert.match(read("lib/agents/create-draft-store.ts"), /private\[\\s_-\]\*key/);
clearCreateDraft(storage);
assert.equal(readCreateDraft(storage), null);

const href = `/discovery/markets/4663/uniswap-v3/${pool}`;
assert.equal(marketRefFromAgentHref(href)?.poolId, pool);
assert.equal(marketRefFromAgentHref("/pairs/native"), null);
const complete = attachedMarketSnapshotFromPayload(
  {
    market: {
      chainId: 4663,
      venueId: "uniswap-v3",
      poolId: pool,
      marketKey,
      pair: "AAA/BBB",
      priceUsd: "1.25",
      liquidityUsd: "80000",
      volume24hUsd: "12000",
      trades24h: 9,
      buys24h: 5,
      sells24h: 4,
      metricsCoverage: "complete",
      metricsAsOf: "2026-12-31T00:00:00.000Z",
    },
  },
  { chainId: 4663, venueId: "uniswap-v3", poolId: pool, href },
);
assert.equal(complete.available, true);
assert.equal(complete.volume24hUsd.kind, "value");
const incomplete = attachedMarketSnapshotFromPayload(
  {
    market: {
      chainId: 4663,
      venueId: "uniswap-v3",
      poolId: pool,
      pair: "AAA/BBB",
      priceUsd: null,
      liquidityUsd: null,
      volume24hUsd: "999",
      trades24h: 3,
      metricsCoverage: "incomplete",
    },
  },
  { chainId: 4663, venueId: "uniswap-v3", poolId: pool, href },
);
assert.equal(incomplete.volume24hUsd.kind, "unavailable");
assert.equal(incomplete.priceUsd.kind, "unavailable");
assert.doesNotMatch(incomplete.volume24hUsd.kind === "unavailable" ? incomplete.volume24hUsd.reason : "", /999/);
const mismatched = attachedMarketSnapshotFromPayload(
  { market: { chainId: 4663, venueId: "uniswap-v3", poolId: "0x4444444444444444444444444444444444444444" } },
  { chainId: 4663, venueId: "uniswap-v3", poolId: pool, href },
);
assert.equal(mismatched.available, false);

async function checkAttachedMarketReads() {
  const loaded = await loadAttachedMarketSnapshot(href, async () => ({
    market: {
      chainId: 4663,
      venueId: "uniswap-v3",
      poolId: pool,
      pair: "AAA/BBB",
      liquidityUsd: "10",
      metricsCoverage: "complete",
      volume24hUsd: "0",
      trades24h: 0,
      buys24h: 0,
      sells24h: 0,
      priceUsd: "1",
    },
  }));
  assert.equal(loaded?.volume24hUsd.kind, "value");
  assert.equal(loaded?.volume24hUsd.kind === "value" ? loaded.volume24hUsd.value : null, "0");
  const failed = await loadAttachedMarketSnapshot(href, async () => {
    throw new Error("down");
  });
  assert.equal(failed?.available, false);
  assert.match(failed?.reason ?? "", /unavailable/);
  const snapshotPanel = html(<AttachedMarketSnapshotPanel snapshot={incomplete} />);
  assert.match(snapshotPanel, /withheld until coverage is complete/);
  assert.doesNotMatch(snapshotPanel, />999</);
  const createSnapshotPanel = html(
    <AttachedMarketSnapshotPanel
      snapshot={incomplete}
      caption="Read-only Discovery figures for the market this create link would attach. Missing or incomplete metrics stay unavailable. This panel does not scan, sign, or start a worker."
    />,
  );
  assert.match(createSnapshotPanel, /create link would attach/);
  assert.doesNotMatch(createSnapshotPanel, />999</);
  assert.match(read("components/agents/definitions/owned-agent-history.tsx"), /loadAttachedMarketSnapshot/);
  assert.doesNotMatch(read("lib/agents/attached-market-read.ts"), /prisma|DISCOVERY_DATABASE_URL|startAgentWorker/);

  const catalog = discoveryCatalogPreviewFromPayload({
    ranking: "unranked",
    rankingReason: null,
    markets: [
      {
        chainId: 4663,
        venueId: "uniswap-v3",
        poolId: pool,
        marketKey,
        pair: "AAA/BBB",
        priceUsd: "1.25",
        liquidityUsd: "80000",
        volume24hUsd: "12000",
        trades24h: 9,
        metricsCoverage: "complete",
      },
      {
        chainId: 4663,
        venueId: "uniswap-v3",
        poolId: "0x4444444444444444444444444444444444444444",
        pair: "CCC/DDD",
        priceUsd: null,
        liquidityUsd: null,
        volume24hUsd: "999",
        trades24h: 3,
        metricsCoverage: "incomplete",
      },
    ],
  });
  assert.equal(catalog.available, true);
  assert.equal(catalog.markets.length, 2);
  assert.equal(catalog.markets[0]?.volume24hUsd.kind, "value");
  assert.equal(catalog.markets[1]?.volume24hUsd.kind, "unavailable");
  assert.doesNotMatch(catalog.markets[1]?.volume24hUsd.kind === "unavailable" ? catalog.markets[1].volume24hUsd.reason : "", /999/);
  const catalogPanel = html(<DiscoveryCatalogPreviewPanel preview={catalog} />);
  assert.match(catalogPanel, /AAA\/BBB/);
  assert.match(catalogPanel, /withheld until coverage is complete/);
  assert.doesNotMatch(catalogPanel, />999</);
  const emptyCatalog = discoveryCatalogPreviewFromPayload({ markets: [] });
  assert.equal(emptyCatalog.available, true);
  assert.match(emptyCatalog.reason ?? "", /no markets/i);
  const failedCatalog = await loadDiscoveryCatalogPreview(async () => {
    throw new Error("down");
  });
  assert.equal(failedCatalog.available, false);
  assert.match(failedCatalog.reason ?? "", /unavailable/);
  const directoryWithCatalog = html(<AgentsDirectory scanners={unsigned} catalogPreview={failedCatalog} />);
  assert.match(directoryWithCatalog, /Discovery catalog data is unavailable/);
  const suggestSource = read("lib/agents/strategy/suggest.ts");
  assert.match(suggestSource, /unreadPairSymbol/);
  assert.doesNotMatch(suggestSource, /observation\.symbol \|\| "TOKEN"/);
  assert.doesNotMatch(suggestSource, /observation\.quoteSymbol \|\| "QUOTE"/);
  assert.match(read("lib/agents/definitions/private-results.ts"), /unreadPairSymbol/);
  console.log("PASS dexomo scanners: capability, create seed, honest status, secret-free reports");
}

void checkAttachedMarketReads();
