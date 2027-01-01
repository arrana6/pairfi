/**
 * Real DYOR and intelligence readiness. Calls the actual route handlers.
 * Does not mock a successful upstream report. Secrets are not printed.
 *
 * Run: node --import tsx scripts/validate-dyor-live-readiness.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GET as dyorGET } from "../app/api/intel/dyor/[chainId]/[address]/route";
import { GET as intelHealthGET } from "../app/api/intelligence/health/route";
import { agentsApiConfigured, callAgentsApi } from "../lib/agents/live/api-client";
import { loadNativeCatalog, nativeApiBase, setNativeCatalogForTests } from "../lib/agents/live/native-catalog";
import { AgentFlowError, getSuggestion, listSuggestions, startPairBuilder, unreadPairSymbol } from "../lib/agents/live/service";
import { intelligenceBackendMode } from "../lib/intelligence/hosted/config";
import { reportScannerStatus, readScannerRuntimeConfig } from "../lib/agents/scanner-capability";
import { dyorResearchChain } from "../lib/agents/live/dyor/context";
import { loadDiscoveryCatalogPreview } from "../lib/agents/discovery-catalog-read";
import { loadObservationCatalog } from "../lib/agents/observations/catalog";
import { agentDiscoveryHistoryMode } from "../lib/agents/observations/discovery-port";
import { getMarketIntelligence } from "../lib/agents/observations";
import { loadIntelligenceHistory } from "../lib/intel/terminal/history";
import { NextRequest } from "next/server";
import { GET as intelTokenGET } from "../app/api/intelligence/[chainId]/[token]/route";

const token = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function presence(key: string): boolean {
  return Boolean(process.env[key]?.trim());
}

async function main() {
  const config = {
    agentsApiConfigured: agentsApiConfigured(),
    intelligenceBackendMode: intelligenceBackendMode(),
    presence: {
      PAIRFI_AGENTS_API_URL: presence("PAIRFI_AGENTS_API_URL"),
      PAIRFI_AGENTS_API_TOKEN: presence("PAIRFI_AGENTS_API_TOKEN"),
      PAIRFI_INTELLIGENCE_API_URL: presence("PAIRFI_INTELLIGENCE_API_URL"),
      PAIRFI_INTELLIGENCE_API_TOKEN: presence("PAIRFI_INTELLIGENCE_API_TOKEN"),
      INTELLIGENCE_DATABASE_URL: presence("INTELLIGENCE_DATABASE_URL"),
      PAIRFI_NATIVE_API_URL: presence("PAIRFI_NATIVE_API_URL"),
      PAIRFI_NATIVE_API_TOKEN: presence("PAIRFI_NATIVE_API_TOKEN"),
      DISCOVERY_DATABASE_URL: presence("DISCOVERY_DATABASE_URL"),
      PAIRFI_DISCOVERY_API_URL: presence("PAIRFI_DISCOVERY_API_URL"),
      AGENTS_DATABASE_URL: presence("AGENTS_DATABASE_URL"),
    },
  };
  console.log(JSON.stringify(config));

  const upstream = await callAgentsApi({
    method: "GET",
    path: `/api/intel/dyor/4663/${token}?format=legacy&window=24h&external=0`,
    previewHost: "127.0.0.1",
    timeoutMs: 4000,
  });
  const dyor = await dyorGET(new Request(`http://127.0.0.1/api/intel/dyor/4663/${token}`), {
    params: Promise.resolve({ chainId: "4663", address: token }),
  });
  const dyorBody = (await dyor.json()) as { error?: string; code?: string };
  const health = await intelHealthGET(new Request("http://127.0.0.1/api/intelligence/health"));
  const healthBody = (await health.json()) as { error?: string };

  console.log(JSON.stringify({
    upstreamStatus: upstream.status,
    upstreamCode: upstream.body && typeof upstream.body === "object" && "code" in upstream.body ? upstream.body.code : null,
    dyorStatus: dyor.status,
    dyorCode: dyorBody.code ?? null,
    dyorError: dyorBody.error ?? null,
    healthStatus: health.status,
    healthError: healthBody.error ?? null,
  }));

  const dyorStatus = reportScannerStatus("dyor", { config: readScannerRuntimeConfig(), signedIn: false });
  if (!config.agentsApiConfigured) {
    assert.equal(upstream.status, 503);
    assert.equal(upstream.body && typeof upstream.body === "object" && "code" in upstream.body ? upstream.body.code : null, "AGENTS_API_NOT_CONFIGURED");
    assert.equal(dyor.status, 503);
    assert.equal(dyorBody.code, "AGENTS_API_NOT_CONFIGURED");
    assert.equal(dyorBody.error, "Agents API is not configured.");
    assert.equal(dyorStatus.availability, "unavailable");
    assert.match(dyorStatus.detail, /agents API is not configured/i);
  } else {
    assert.notEqual(dyorBody.code, "AGENTS_API_NOT_CONFIGURED");
  }

  if (config.intelligenceBackendMode === "unavailable") {
    assert.equal(health.status, 503);
    assert.match(healthBody.error ?? "", /Fail closed/);
  }

  const unsupported = await dyorGET(new Request(`http://127.0.0.1/api/intel/dyor/31337/${token}`), {
    params: Promise.resolve({ chainId: "31337", address: token }),
  });
  const unsupportedBody = (await unsupported.json()) as { code?: string };
  assert.equal(unsupported.status, 422);
  assert.equal(unsupportedBody.code, "UNSUPPORTED_CHAIN");
  assert.deepEqual(dyorResearchChain(4663), { chainId: 4663, notice: null });
  assert.deepEqual(dyorResearchChain(46630), { chainId: 46630, notice: null });
  assert.equal(dyorResearchChain(31337).chainId, 4663);
  assert.match(dyorResearchChain(31337).notice ?? "", /Discovery chain 4663/);
  assert.match(readFileSync(new URL("../components/agents/live/dyor-panel.tsx", import.meta.url), "utf8"), /dyorResearchChain/);
  assert.doesNotMatch(readFileSync(new URL("../components/agents/live/dyor-panel.tsx", import.meta.url), "utf8"), /\/api\/intel\/dyor\/\$\{activeChain\.id\}/);

  const catalog = await loadNativeCatalog("127.0.0.1");
  const feed = await listSuggestions({ limit: 12 });
  console.log(JSON.stringify({
    nativeApiConfigured: nativeApiBase() != null,
    catalogAvailable: catalog.available,
    catalogReason: catalog.reason,
    catalogPairs: catalog.pairs.length,
    feedAvailable: feed.available,
    feedReason: feed.reason,
    suggestionCount: feed.suggestions.length,
  }));
  if (nativeApiBase() == null) {
    assert.equal(catalog.available, false);
    assert.equal(catalog.reason, "DEXOMO native API is not configured.");
    assert.equal(catalog.pairs.length, 0);
    assert.equal(feed.available, false);
    assert.equal(feed.reason, "DEXOMO native API is not configured.");
    assert.equal(feed.suggestions.length, 0);
  } else if (!catalog.available) {
    assert.equal(feed.available, false);
    assert.equal(feed.suggestions.length, 0);
  }

  const discoveryCatalog = await loadDiscoveryCatalogPreview();
  const observation = await loadObservationCatalog({ chainId: 4663, token, previewHost: "127.0.0.1" });
  const intelligence = await getMarketIntelligence(token, { chainId: 4663, previewHost: "127.0.0.1" });
  const intelToken = await intelTokenGET(new NextRequest(`http://127.0.0.1/api/intelligence/4663/${token}`), {
    params: Promise.resolve({ chainId: "4663", token }),
  });
  const intelTokenBody = (await intelToken.json()) as { availability?: string; sourceAvailability?: { discovery?: string } };
  console.log(JSON.stringify({
    discoveryCatalogAvailable: discoveryCatalog.available,
    discoveryCatalogReason: discoveryCatalog.reason,
    discoveryCatalogCount: discoveryCatalog.markets.length,
    observationDiscovery: observation.availability.discovery,
    observationPools: observation.pools.length,
    intelligenceAvailability: intelligence.availability,
    intelligenceDiscovery: intelligence.sourceAvailability.discovery,
    intelTokenStatus: intelToken.status,
    intelTokenAvailability: intelTokenBody.availability ?? null,
    intelTokenDiscovery: intelTokenBody.sourceAvailability?.discovery ?? null,
  }));
  const historyPool = {
    chainId: 4663,
    poolId: "0x3333333333333333333333333333333333333333",
    poolAddress: "0x3333333333333333333333333333333333333333",
    sourceType: "ROBINHOOD_V3" as const,
    venue: "uniswap-v3",
    baseToken: token,
    quoteToken: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    baseSymbol: null,
    quoteSymbol: null,
    price: null,
    priceUsd: null,
    volumeUsd: null,
    liquidityUsd: null,
    trades: null,
    ageSeconds: null,
    observedAt: new Date().toISOString(),
    poolCreatedAt: null,
    lastActivityAt: null,
    metadata: {},
  };
  const historyMode = agentDiscoveryHistoryMode();
  const history = await loadIntelligenceHistory(historyPool, new Date(), "127.0.0.1", { discovery: historyMode });
  console.log(JSON.stringify({
    historyMode,
    historyCandles: history.candles.length,
    historyTrades: history.trades.length,
    historyLimitations: history.limitations,
  }));

  if (presence("DISCOVERY_DATABASE_URL") && !presence("PAIRFI_DISCOVERY_API_URL") && process.env.VERCEL !== "1") {
    assert.equal(discoveryCatalog.available, true);
    assert.equal(observation.availability.discovery, "available");
    assert.equal(intelligence.sourceAvailability.discovery, "available");
    assert.equal(intelToken.status, 200);
    assert.equal(intelTokenBody.sourceAvailability?.discovery, "available");
    assert.equal(historyMode, "database");
    assert.equal(history.limitations.some((line) => /Discovery history read \d unavailable/.test(line)), false);
    assert.match(history.limitations.join(" "), /partial/);
  } else if (!presence("DISCOVERY_DATABASE_URL") && !presence("PAIRFI_DISCOVERY_API_URL")) {
    assert.equal(observation.availability.discovery, "unavailable");
    assert.equal(historyMode, "http");
  }

  if (!presence("AGENTS_DATABASE_URL") && !config.agentsApiConfigured) {
    setNativeCatalogForTests(async () => ({ available: true, reason: null, pairs: [], quotes: [] }));
    try {
      const storageFeed = await listSuggestions({ limit: 12 });
      console.log(JSON.stringify({ storageFeedAvailable: storageFeed.available, storageFeedReason: storageFeed.reason, storageSuggestionCount: storageFeed.suggestions.length }));
      assert.equal(storageFeed.available, false);
      assert.equal(storageFeed.reason, "Agents storage is not configured.");
      assert.equal(storageFeed.suggestions.length, 0);
      assert.doesNotMatch(storageFeed.reason ?? "", /indexer|AGENTS_DATABASE_URL|postgres/i);
    } finally {
      setNativeCatalogForTests(null);
    }
  }

  if (!presence("AGENTS_DATABASE_URL") && !config.agentsApiConfigured) {
    let builderError: { name: string; message: string; status: number | null } | null = null;
    try {
      await startPairBuilder({
        baseToken: token,
        quoteAsset: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        caller: null,
      });
    } catch (err) {
      builderError = {
        name: err instanceof Error ? err.name : "error",
        message: err instanceof Error ? err.message : "error",
        status: err instanceof AgentFlowError ? err.status : null,
      };
    }
    let suggestionError: { name: string; message: string; status: number | null } | null = null;
    try {
      await getSuggestion("missing-suggestion");
    } catch (err) {
      suggestionError = {
        name: err instanceof Error ? err.name : "error",
        message: err instanceof Error ? err.message : "error",
        status: err instanceof AgentFlowError ? err.status : null,
      };
    }
    console.log(JSON.stringify({ builderError, suggestionError }));
    assert.equal(builderError?.message, "Agents storage is not configured.");
    assert.equal(builderError?.status, 503);
    assert.doesNotMatch(builderError?.message ?? "", /AGENTS_DATABASE_URL|postgres/i);
    assert.equal(suggestionError?.message, "Agents storage is not configured.");
    assert.equal(suggestionError?.status, 503);
  }

  assert.equal(unreadPairSymbol(null), "Symbol unavailable");
  assert.equal(unreadPairSymbol("  "), "Symbol unavailable");
  assert.equal(unreadPairSymbol("USDG"), "USDG");
  assert.doesNotMatch(readFileSync(new URL("../lib/agents/live/service.ts", import.meta.url), "utf8"), /\?\? \"TOKEN\"|\?\? \"QUOTE\"/);

  console.log("PASS dyor live readiness: real route status, no mocked success");
}

void main();
