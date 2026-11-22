/** Deterministic fixtures and mocked read transports only. No live database or chain access. */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET } from "../app/api/intelligence/[chainId]/[token]/route";
import { buildMarketIntelligence } from "../lib/intel/terminal/compute";
import { loadIntelligenceHistory } from "../lib/intel/terminal/history";
import { calculate, compare, metric } from "../lib/intel/terminal/metrics";
import { INTELLIGENCE_WINDOWS, type AssetIntelligence, type IntelligenceHistory, type IntelligenceInput, type IntelligenceMetric } from "../lib/intel/terminal/types";
import { createObservationApi, emptyObservationCatalog } from "../lib/agents/observations/service";
import { createRobinhoodObservationProvider } from "../lib/agents/strategy/chain-provider";
import { blankObservationQuery } from "../lib/agents/strategy/observations";
import { observeAssets, observePools, poolFromDiscoveryMarket } from "../lib/agents/observations/normalize";
import { setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { loadObservationCatalog } from "../lib/agents/observations/catalog";
import { buildSignals } from "../lib/agents/strategy/signals";
import type { CompiledStrategy } from "../lib/agents/strategy/types";

const NOW = new Date("2026-10-10T12:00:00.000Z");
const TOKEN = `0x${"11".repeat(20)}`, QUOTE = `0x${"22".repeat(20)}`, POOL = `0x${"33".repeat(20)}`, WALLET = `0x${"44".repeat(20)}`;
const iso = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

function fixture(): IntelligenceInput {
  const catalog = emptyObservationCatalog(NOW, 4663, 46630);
  catalog.availability = { discovery: "available", native: "unavailable", snapshots: "available", transfers: "available" };
  catalog.pools = [{ chainId: 4663, poolId: POOL, poolAddress: POOL, sourceType: "ROBINHOOD_V2", venue: "uniswap-v2", baseToken: TOKEN, quoteToken: QUOTE, baseSymbol: "BASE", quoteSymbol: "QUOTE",
    price: "1.1", priceUsd: "1.1", volumeUsd: "10000", liquidityUsd: "8800", trades: null, poolCreatedAt: iso(-10_000), lastActivityAt: iso(-1) }];
  const history: IntelligenceHistory = { candles: [], snapshots: [], trades: [], tradeCoverage: null, limitations: [] };
  for (const interval of [5, 60]) {
    const count = interval === 5 ? 61 : 121;
    for (let i = count; i > 0; i--) {
      const minutes = -i * interval;
      history.candles.push({ id: `${interval}:${i}`, timestamp: iso(minutes), intervalMs: interval * 60_000, source: "fixture.candle", completeness: "complete",
        openUsd: "1", closeUsd: i <= 3 ? "1.1" : "1", openQuote: "2", closeQuote: "3", volumeQuote: "11", volumeUsd: interval === 5 && i <= 3 ? "380" : String(i * 10), buys: 2, sells: 1, transactions: 3 });
      history.snapshots.push({ id: `${interval}:${i}`, timestamp: iso(minutes), source: "fixture.snapshot", completeness: "complete", priceUsd: "1", liquidityUsd: "10000" });
      catalog.holderSnapshots.push({ chainId: 4663, tokenAddress: TOKEN, capturedAt: iso(minutes), completeness: "complete", holderCount: 100, top10Concentration: null, top20Concentration: null });
    }
  }
  // 15m current volume 1,140 vs previous 300.
  for (const candle of history.candles.filter(row => row.intervalMs === 300_000 && Date.parse(row.timestamp) >= Date.parse(iso(-30)) && Date.parse(row.timestamp) < Date.parse(iso(-15)))) candle.volumeUsd = "100";
  history.snapshots.push({ id: "now", timestamp: iso(0), source: "fixture.snapshot", completeness: "complete", priceUsd: "1.1", liquidityUsd: "8800" });
  catalog.holderSnapshots.push({ chainId: 4663, tokenAddress: TOKEN, capturedAt: iso(0), completeness: "complete", holderCount: 120, top10Concentration: null, top20Concentration: null });
  for (let i = 0; i < 9; i++) history.trades.push({ id: `trade-${i}`, timestamp: iso(-14 + i), source: "fixture.trade", completeness: "complete", txHash: `tx${i}`, logIndex: i, trader: i % 2 ? WALLET : QUOTE, side: i % 3 ? "BUY" : "SELL" });
  catalog.transfers = [{ chainId: 4663, tokenAddress: TOKEN, from: POOL, to: WALLET, timestamp: iso(-2), txHash: "flow", logIndex: 0, blockNumber: "10", amount: "900719925474099300000" },
    { chainId: 4663, tokenAddress: TOKEN, from: WALLET, to: POOL, timestamp: iso(-1), txHash: "flow", logIndex: 1, blockNumber: "11", amount: "4" }];
  return { asset: observeAssets(catalog, NOW, { token: TOKEN, chainId: 4663 })[0], pool: observePools(catalog, NOW)[0], catalog, history, now: NOW };
}

function verifyEvidence(value: unknown, ids: Set<string>) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) { for (const item of value) verifyEvidence(item, ids); return; }
  const row = value as Record<string, unknown>;
  if ("availability" in row && "value" in row) {
    const m = row as IntelligenceMetric;
    if (m.value == null) assert.equal(m.availability, "unavailable");
    else { assert.ok(Number.isFinite(Number(m.value))); assert.ok(m.evidenceIds.length > 0); }
    for (const id of m.evidenceIds) assert.ok(ids.has(id), `Unresolved evidence ${id}`);
  }
  for (const child of Object.values(row)) verifyEvidence(child, ids);
}

async function main() {
  const input = fixture(), result = buildMarketIntelligence(input);
  for (const [window, ms] of Object.entries(INTELLIGENCE_WINDOWS)) {
    const row = result.windows[window as keyof typeof INTELLIGENCE_WINDOWS];
    assert.equal(Date.parse(row.current.end) - Date.parse(row.current.start), ms);
    assert.equal(row.previous.end, row.current.start);
    assert.equal(row.baseline.end, row.current.start);
    assert.equal(Date.parse(row.baseline.end) - Date.parse(row.baseline.start), ms * 4);
    assert.equal(row.current.metrics.volumeUsd.availability, "available", window);
    assert.ok(row.vsPrevious.volumeUsd.percent.value != null, window);
    assert.ok(row.vsBaseline.volumeUsd.ratio.value != null, window);
    assert.ok(row.anomalyScore.value != null, window);
    assert.equal(row.current.metrics.liquidityDeltaPct.value, "-12");
    assert.equal(row.current.metrics.holderGrowth.value, "20");
    assert.equal(row.current.metrics.holderGrowthPct.value, "20");
  }
  const quarter = result.windows["15m"];
  assert.equal(quarter.vsPrevious.volumeUsd.ratio.value, "3.8");
  assert.equal(quarter.vsPrevious.volumeUsd.percent.value, "280");
  assert.equal(quarter.vsPrevious.volumeUsd.delta.value, "840");
  assert.equal(quarter.current.metrics.volumeVelocity.value, "76");
  assert.equal(quarter.current.metrics.priceDeltaPct.value, "10");
  assert.equal(quarter.current.metrics.priceQuoteDeltaPct.value, "50");
  assert.equal(quarter.current.metrics.volumeQuote.value, "33");
  assert.equal(quarter.current.metrics.volumeQuote.unit, `quote:${QUOTE}`);
  assert.equal(quarter.baseline.metrics.volumeQuote.unit, `quote:${QUOTE}`);
  assert.equal(quarter.current.metrics.uniqueTraders.value, "2");
  assert.equal(quarter.current.metrics.walletInflow.value, "900719925474099300000");
  assert.equal(quarter.current.metrics.walletInflow.availability, "partial");
  assert.equal(quarter.current.metrics.walletOutflow.value, "4");
  assert.equal(quarter.current.metrics.trendPersistence.value, "1");
  assert.equal(quarter.current.metrics.volatility.value, "0");
  assert.ok(result.whyNow.some(row => row.kind === "window_comparison" && row.window === "15m" && row.operands.ratio.value === "3.8"));
  assert.ok(result.whyNow.some(row => row.kind === "price_liquidity_divergence" && row.window === "15m"));
  verifyEvidence(result, new Set(result.provenance.map(row => row.id)));
  assert.doesNotThrow(() => JSON.stringify(result));
  assert.equal(calculate("0.000000000000000000000000000001", "0.000000000000000000000000000002", "add"), "0.000000000000000000000000000003");
  assert.equal(calculate("900719925474099300000", "1", "add"), "900719925474099300001");

  const zero = metric("0", "USD", NOW, iso(0), ["zero"]);
  assert.equal(zero.value, "0");
  assert.equal(compare(metric("10", "USD", NOW, iso(0), ["ten"]), zero, NOW).ratio.value, null);
  for (const value of [null, "", "NaN", "Infinity"]) assert.equal(metric(value, "USD", NOW, iso(0), ["id"]).value, null);
  assert.equal(metric("1", "USD", NOW, iso(1), ["future"]).value, null);
  assert.equal(metric("1", "USD", NOW, iso(-60), ["old"]).freshness.status, "stale");

  const missing = fixture();
  missing.history.candles = missing.history.candles.filter(row => row.timestamp !== iso(-10));
  assert.equal(buildMarketIntelligence(missing).windows["15m"].current.metrics.volumeUsd.value, null);
  const nullUsd = fixture();
  nullUsd.history.candles.find(row => row.timestamp === iso(-10))!.volumeUsd = null;
  assert.equal(buildMarketIntelligence(nullUsd).windows["15m"].vsPrevious.volumeUsd.ratio.value, null);
  assert.equal(buildMarketIntelligence(nullUsd).windows["15m"].current.metrics.volumeQuote.value, "33");
  const duplicate = fixture();
  duplicate.history.candles.push(duplicate.history.candles[0]);
  duplicate.history.trades.push(duplicate.history.trades[0]);
  duplicate.catalog.transfers.push(duplicate.catalog.transfers[0]);
  assert.equal(buildMarketIntelligence(duplicate).windows["15m"].current.metrics.uniqueTraders.value, "2");
  assert.equal(buildMarketIntelligence(duplicate).windows["15m"].current.metrics.walletInflow.value, quarter.current.metrics.walletInflow.value);
  const future = fixture();
  future.history.snapshots.push({ ...future.history.snapshots.at(-1)!, id: "future", timestamp: iso(1), liquidityUsd: "1" });
  future.catalog.holderSnapshots.push({ ...future.catalog.holderSnapshots.at(-1)!, capturedAt: iso(1), holderCount: 999 });
  assert.equal(buildMarketIntelligence(future).current.holders.value, "120");
  assert.equal(buildMarketIntelligence(future).windows["15m"].current.metrics.liquidityDeltaPct.value, "-12");
  const partial = fixture();
  partial.history.candles.forEach(row => { row.completeness = "partial"; });
  const partialResult = buildMarketIntelligence(partial);
  assert.equal(partialResult.windows["15m"].vsPrevious.volumeUsd.ratio.availability, "partial");
  assert.equal(partialResult.whyNow.length, 0);
  assert.equal(partialResult.windows["15m"].current.metrics.uniqueTraders.value, null);
  const short = fixture();
  short.history.candles = short.history.candles.filter(row => Date.parse(row.timestamp) >= Date.parse(iso(-30)));
  assert.equal(buildMarketIntelligence(short).windows["15m"].vsBaseline.volumeUsd.ratio.value, null);
  const flat = fixture();
  flat.history.candles.forEach(row => { row.volumeUsd = "1"; });
  assert.equal(buildMarketIntelligence(flat).windows["15m"].anomalyScore.value, null);
  const noTraders = fixture();
  noTraders.history.trades[0].trader = null;
  assert.equal(buildMarketIntelligence(noTraders).windows["15m"].current.metrics.uniqueTraders.value, null);
  const v4 = fixture();
  v4.pool.poolAddress = null;
  assert.equal(buildMarketIntelligence(v4).windows["15m"].current.metrics.walletInflow.value, null);
  const quote = fixture();
  quote.asset.token = QUOTE;
  assert.equal(buildMarketIntelligence(quote).current.priceUsd.value, null);
  assert.equal(buildMarketIntelligence(quote).windows["15m"].current.metrics.priceDeltaPct.value, null);
  assert.equal(buildMarketIntelligence(quote).windows["15m"].current.metrics.buys.value, "3");
  assert.equal(observeAssets(input.catalog, NOW, { chainId: 4663, token: QUOTE })[0].priceUsd, null);
  const crossChain = fixture();
  crossChain.catalog.holderSnapshots = crossChain.catalog.holderSnapshots.map(row => ({ ...row, chainId: 46630 }));
  crossChain.catalog.transfers = crossChain.catalog.transfers.map(row => ({ ...row, chainId: 46630 }));
  assert.equal(buildMarketIntelligence(crossChain).current.holders.value, null);
  assert.equal(buildMarketIntelligence(crossChain).current.walletInflow.value, null);
  const empty = fixture();
  empty.history = { candles: [], snapshots: [], trades: [], tradeCoverage: null, limitations: [] };
  empty.catalog.transfers = []; empty.catalog.holderSnapshots = [];
  const emptyResult = buildMarketIntelligence(empty);
  assert.equal(emptyResult.windows["24h"].current.metrics.volumeUsd.value, null);
  assert.equal(emptyResult.current.transactions.value, null, "Do not relabel lifetime counts as 24h counts");
  assert.equal(emptyResult.current.walletInflow.value, null);

  // Temporal lead evidence requires measured buyer acceleration in an earlier, disjoint window.
  const lead = fixture();
  lead.history.trades = [];
  for (let w = 4; w >= 0; w--) {
    const buyers = w > 1 ? 2 : w === 1 ? 4 : 8;
    const rows = lead.history.candles.filter(row => row.intervalMs === 300_000 && Date.parse(row.timestamp) >= Date.parse(iso(-(w + 1) * 15)) && Date.parse(row.timestamp) < Date.parse(iso(-w * 15)));
    rows.forEach((row, i) => { row.openUsd = "1"; row.closeUsd = w === 0 ? "1.1" : "1"; row.transactions = i === 0 ? buyers : 0; row.buys = row.transactions; row.sells = 0; });
    for (let i = 0; i < buyers; i++) lead.history.trades.push({ id: `lead${w}:${i}`, timestamp: iso(-(w + 1) * 15 + 1), source: "fixture.trade", completeness: "complete", txHash: `lead${w}:${i}`, logIndex: 0, trader: `wallet${i}`, side: "BUY" });
  }
  assert.ok(buildMarketIntelligence(lead).whyNow.some(row => row.kind === "buyer_growth_precedes_price" && row.window === "15m"));

  // Existing provider interface and strategy semantics stay intact; only certified history enables growth.
  const api = createObservationApi(async () => input.catalog, () => NOW, async () => input.history);
  const query = blankObservationQuery(NOW.toISOString());
  const providerResult = await createRobinhoodObservationProvider(api).load(query);
  const observed = providerResult.observations.find(row => row.subjectRef === TOKEN)!;
  assert.equal(observed.volumeGrowthPct, Number(result.windows["24h"].vsPrevious.volumeUsd.percent.value));
  assert.ok(observed.evidence.intelligence);
  const signals = buildSignals({ observation: observed, strategy: { signals: ["VOLUME_GROWTH"], weights: { VOLUME_GROWTH: 1 }, minVolumeGrowthPct: 30 } as CompiledStrategy, runId: "run", agentId: "agent", idFor: () => "signal" });
  const signalEvidence = signals[0].evidence;
  assert.equal(signalEvidence.marketKey, result.market.key);
  assert.equal((signalEvidence.measurement as IntelligenceMetric).value, result.windows["24h"].vsPrevious.volumeUsd.percent.value);
  assert.equal(signalEvidence.href, `/discovery/markets/4663/uniswap-v2/${POOL}`);
  assert.ok(Array.isArray(signalEvidence.provenance) && signalEvidence.provenance.length > 0);
  const unmeasured = structuredClone(observed);
  const percent = (unmeasured.evidence.intelligence as AssetIntelligence).markets.find(row => row.market.assetSide === "base")!.windows["24h"].vsPrevious.volumeUsd.percent;
  percent.availability = "unavailable";
  percent.value = "0";
  unmeasured.volumeGrowthPct = null;
  unmeasured.volumeUsd = 0;
  const hidden = buildSignals({ observation: unmeasured, strategy: { signals: ["VOLUME_GROWTH"], weights: { VOLUME_GROWTH: 1 }, minVolumeGrowthPct: 30 } as CompiledStrategy, runId: "run", agentId: "agent", idFor: () => "hidden" })[0];
  assert.equal(hidden.available, false);
  assert.equal(hidden.evidence.coverage, "unavailable");
  assert.equal(hidden.evidence.volumeUsd, null);
  assert.equal("measurement" in hidden.evidence, false);
  assert.equal(hidden.evidence.marketKey, result.market.key);
  assert.equal(hidden.evidence.href, `/discovery/markets/4663/uniswap-v2/${POOL}`);
  assert.equal("canExecute" in hidden.evidence, false);
  const unnamed = structuredClone(unmeasured);
  unnamed.venueId = null;
  unnamed.poolId = null;
  const unnamedMarket = (unnamed.evidence.intelligence as AssetIntelligence).markets.find(row => row.market.assetSide === "base")!;
  unnamedMarket.market.venue = "";
  unnamedMarket.market.poolId = "";
  unnamedMarket.market.key = "not-a-market";
  delete (unnamed.evidence as { appliedScope?: unknown }).appliedScope;
  const noHref = buildSignals({ observation: unnamed, strategy: { signals: ["VOLUME_GROWTH"], weights: { VOLUME_GROWTH: 1 }, minVolumeGrowthPct: 30 } as CompiledStrategy, runId: "run", agentId: "agent", idFor: () => "none" })[0];
  assert.equal(noHref.evidence.volumeUsd, null);
  assert.equal("measurement" in noHref.evidence, false);
  assert.equal("href" in noHref.evidence, false);
  // Integration: runtime wallet evidence must survive alongside certified intelligence.
  const combined = fixture();
  combined.catalog.walletObservations = [{ chainId: 4663, tokenAddress: TOKEN, wallet: WALLET, classification: "WALLET_CONVERGENCE",
    window: "agents:24h", observedAt: iso(-1), netFlow: "10", txHash: "convergence", blockNumber: "11", logIndex: 0,
    evidence: { walletCount: 2, wallets: [WALLET, QUOTE] } }];
  combined.catalog.transferCoverage = { historyComplete: false, windowComplete: false, coveredFrom: iso(-1440), coveredTo: iso(0), truncated: false };
  const combinedProvider = createRobinhoodObservationProvider(createObservationApi(async () => combined.catalog, () => NOW, async () => combined.history));
  const combinedObservation = (await combinedProvider.load(query)).observations.find(row => row.subjectRef === TOKEN)!;
  assert.equal(combinedObservation.volumeGrowthPct, observed.volumeGrowthPct);
  assert.equal(combinedObservation.walletConvergence, 2);
  assert.equal(combinedObservation.whaleAccumulationWallets, null, "Partial coverage must not invent a zero-wallet result");
  assert.ok(combinedObservation.evidence.intelligence);
  assert.deepEqual(combinedObservation.evidence.walletConvergence, [combined.catalog.walletObservations[0].evidence]);
  const convergenceSignal = buildSignals({ observation: combinedObservation, strategy: { signals: ["WALLET_CONVERGENCE"], weights: { WALLET_CONVERGENCE: 1 } } as CompiledStrategy, runId: "run", agentId: "agent", idFor: () => "wallet-signal" })[0];
  assert.equal(convergenceSignal.value, 2);
  assert.equal(convergenceSignal.evidence.coverage, "partial");
  combined.catalog.transferCoverage.windowComplete = true;
  assert.equal((await combinedProvider.load(query)).observations.find(row => row.subjectRef === TOKEN)!.whaleAccumulationWallets, 0);
  const direction = fixture(); direction.catalog.pools[0].metadata = { buyCount: 7, sellCount: 2 };
  const directionalBatch = await createRobinhoodObservationProvider(createObservationApi(async () => direction.catalog, () => NOW)).load(query);
  assert.equal(directionalBatch.observations.find(row => row.subjectRef === QUOTE)?.buyCount, 2);
  assert.equal(directionalBatch.observations.find(row => row.subjectRef === QUOTE)?.sellCount, 7);
  const partialApi = createObservationApi(async () => partial.catalog, () => NOW, async () => partial.history);
  assert.equal((await createRobinhoodObservationProvider(partialApi).load(query)).observations.find(row => row.subjectRef === TOKEN)!.volumeGrowthPct, null);
  const failedApi = createObservationApi(async () => input.catalog, () => NOW, async () => { throw new Error("offline"); });
  assert.equal((await failedApi.getMarketIntelligence(TOKEN, { chainId: 4663 })).markets[0].windows["5m"].current.metrics.volumeUsd.value, null);
  const absent = await createObservationApi(async () => emptyObservationCatalog(NOW, 4663, 46630), () => NOW).getMarketIntelligence(TOKEN, { chainId: 4663 });
  assert.equal(absent.availability, "unavailable");
  assert.equal(absent.sourceAvailability.discovery, "unavailable");
  const stored = fixture(); stored.catalog.pools[0].observedAt = iso(-60);
  assert.equal(observePools(stored.catalog, NOW)[0].observedAt, iso(-60));

  await transportTests(input);
  const invalid = await GET(new NextRequest("http://localhost/api/intelligence/1/bad"), { params: Promise.resolve({ chainId: "1", token: "bad" }) });
  assert.equal(invalid.status, 400);
  const invalidPool = await GET(new NextRequest(`http://localhost/api/intelligence/4663/${TOKEN}?venue=x`), { params: Promise.resolve({ chainId: "4663", token: TOKEN }) });
  assert.equal(invalidPool.status, 400);
  console.log("terminal intelligence: all windows, arithmetic, coverage, provenance, transport, provider and route checks passed");
}

async function transportTests(input: IntelligenceInput) {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  try {
    delete process.env.AGENTS_DATABASE_URL;
    process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.test/";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "test-only";
    globalThis.fetch = async () => Response.json({ interval: "5m", history: "partial-indexed", candles: [{ t: iso(-5), oUsd: "1", cUsd: "2", v: "999", n: 1, buyCount: 1, sellCount: 0 }], swaps: [] });
    const discovery = await loadIntelligenceHistory(input.pool, NOW);
    assert.equal(discovery.candles[0].volumeUsd, null, "Ambiguous discovery v must never become USD");
    assert.equal(discovery.candles[0].completeness, "partial");
    assert.equal(discovery.tradeCoverage, null);
    process.env.PAIRFI_NATIVE_API_URL = "https://native.test/";
    process.env.PAIRFI_NATIVE_API_TOKEN = "test-only-token".repeat(3);
    globalThis.fetch = async (url, options) => {
      assert.equal(options?.redirect, "error");
      if (String(url).includes("/trades")) return Response.json({ trades: [{ id: "n", timestamp: iso(-3), txHash: "native", logIndex: 0, wallet: WALLET, side: "BUY" }] });
      return Response.json({ history: "complete", candles: [{ t: iso(-5), cUsd: "2", v: "42", liq: "0", n: 1 }] });
    };
    const native = await loadIntelligenceHistory({ ...input.pool, chainId: 46630, sourceType: "PAIRFI_NATIVE" }, NOW);
    assert.equal(native.candles[0].volumeUsd, "42");
    assert.equal(native.candles[0].openUsd, null);
    assert.equal(native.snapshots[0].liquidityUsd, null);
    assert.equal(native.trades[0].trader, WALLET);
    let exactReads = 0;
    globalThis.fetch = async (url) => {
      assert.equal(new URL(String(url)).pathname, `/api/markets/${POOL}`);
      exactReads++;
      return Response.json({ market: { pairId: POOL, base: { address: TOKEN, symbol: "BASE" }, quote: { address: QUOTE, symbol: "QUOTE" }, priceUsd: "2", priceQuote: "3", createdAt: iso(-60) } });
    };
    const exact = await loadObservationCatalog({ chainId: 46630, token: TOKEN, poolId: POOL, venue: "pairfi-native" });
    assert.equal(exactReads, 1);
    assert.equal(exact.pools[0].price, "3");
    assert.equal(exact.pools[0].chainId, 46630);
    globalThis.fetch = async (url) => {
      assert.equal(new URL(String(url)).pathname, `/markets/4663/uniswap-v2/${POOL}`);
      return Response.json({ market: { chainId: 4663, poolId: POOL, poolAddress: POOL, venueId: "uniswap-v2", base: { address: TOKEN, normalizedAddress: TOKEN, symbol: "BASE" }, quote: { address: QUOTE, normalizedAddress: QUOTE, symbol: "QUOTE" }, priceQuote: "4", metricsAsOf: iso(-5) } });
    };
    const exactDiscovery = await loadObservationCatalog({ chainId: 4663, token: TOKEN, poolId: POOL, venue: "uniswap-v2" });
    assert.equal(exactDiscovery.pools[0].price, "4");
    const previewHost = "pairfi-intelligence-me-deb8.vercel.app";
    let authenticatedReads = 0;
    globalThis.fetch = async (url, options) => {
      assert.equal(new Headers(options?.headers).get("x-pairfi-preview-host"), previewHost, "Native API requires the original request host on catalog and history reads");
      authenticatedReads++;
      const path = new URL(String(url)).pathname;
      if (path === `/api/markets/${POOL}`) return Response.json({ market: { pairId: POOL, base: { address: TOKEN, symbol: "BASE" }, quote: { address: QUOTE, symbol: "QUOTE" }, priceUsd: "2", priceQuote: "3", createdAt: iso(-60) } });
      if (path.endsWith("/chart")) return Response.json({ history: "empty", candles: [] });
      if (path.endsWith("/trades")) return Response.json({ trades: [] });
      throw new Error(`Unexpected read: ${path}`);
    };
    const response = await GET(new NextRequest(`https://${previewHost}/api/intelligence/46630/${TOKEN}?venue=pairfi-native&poolId=${POOL}`), { params: Promise.resolve({ chainId: "46630", token: TOKEN }) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.sourceAvailability.native, "available");
    assert.equal(body.markets[0].current.priceQuote.value, "3");
    assert.equal(authenticatedReads, 4);
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.equal((await loadIntelligenceHistory(input.pool, NOW)).candles.length, 0);
    // Reuse both existing observation tables, with exact chain/pool/venue identity and bounded horizon.
    process.env.AGENTS_DATABASE_URL = "postgresql://test:test@127.0.0.1:1/intelligence_test";
    setAgentsDatabaseForTests({ poolObservation: { findMany: async (args: { where: { chainId: number; venue: string }; take: number }) => {
      assert.equal(args.where.chainId, 4663); assert.equal(args.where.venue, "uniswap-v2"); assert.equal(args.take, 1000);
      return [{ id: "stored", observedAt: NOW, priceUsd: { toFixed: () => "2" }, liquidityUsd: { toFixed: () => "100" } }];
    } }, assetObservation: { findMany: async () => [{ id: "asset", chainId: 4663, token: TOKEN, observedAt: NOW, holderCount: 7 }] } } as unknown as AgentsDatabase);
    const withStored = await loadIntelligenceHistory(input.pool, NOW);
    assert.equal(withStored.snapshots[0].priceUsd, "2");
    assert.equal(withStored.holderSnapshots?.[0].holderCount, 7);
    assert.equal(withStored.holderSnapshots?.[0].completeness, "partial");
    // Discovery metadata already carries certified rolling counts; no lifetime fallback.
    const mapped = poolFromDiscoveryMarket({ chainId: 4663, poolId: POOL, poolAddress: POOL, venueId: "uniswap-v2", base: { address: TOKEN, normalizedAddress: TOKEN, symbol: "BASE" }, quote: { address: QUOTE, normalizedAddress: QUOTE, symbol: "QUOTE" }, metricsAsOf: iso(-5), buys24h: 2, sells24h: 0, trades24h: 2 } as Parameters<typeof poolFromDiscoveryMarket>[0]);
    assert.equal(mapped.metadata?.buyCount, 2);
    assert.equal(mapped.observedAt, iso(-5));
  } finally {
    setAgentsDatabaseForTests(null); globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
