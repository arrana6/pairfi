import { createHash } from "node:crypto";
import { z } from "zod";
import { loadObservationCatalog } from "@/lib/agents/observations/catalog";
import { createObservationApi } from "@/lib/agents/observations/service";
import { loadIntelligenceHistory } from "@/lib/intel/terminal/history";
import { lookupExternalSources } from "@/lib/intel/providers";
import { INTEL_WINDOW_MS } from "@/lib/intel/constants";
import type { IntelligenceHistory, IntelligenceMetric } from "@/lib/intel/terminal/types";
import { HOSTED_DYOR_VERSION, ReportError, validateHostedDyorReport, addressSchema, type HostedDyorReport, type HostedClaim, type ReportRequest } from "@/lib/intel/report-contract";
import { nativeApiBase, nativeGet } from "../native-catalog";
import { parseSource, source, sourceRead } from "./report-sources";

const BACKEND_TIMEOUT_MS = 10_500;
const ADAPTER = "public-dyor/ask-v1";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const validTime = (value: string | undefined | null): string | null => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const unavailableSection = (reason: string): HostedDyorReport["liquidityActivity"] => ({ availability: "unavailable", unavailableReason: reason, claims: [] });

/** Existing Agents endpoint only. No ingestion, Agent history, private owner input, or report cache. */
export async function buildHostedDyorReport(request: ReportRequest, previewHost: string): Promise<HostedDyorReport> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      assembleReport(request, previewHost, controller.signal),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ReportError(503, "SOURCE_UNAVAILABLE")); }, BACKEND_TIMEOUT_MS); }),
    ]);
  } finally { clearTimeout(timer); controller.abort(); }
}

async function assembleReport(request: ReportRequest, previewHost: string, signal: AbortSignal): Promise<HostedDyorReport> {
  const catalog = await loadObservationCatalog({ chainId: request.chainId, token: request.token, venue: request.venue ?? undefined, poolId: request.poolId ?? undefined, previewHost, marketSourcePolicy: "api-only", signal });
  if (!catalog.pools.length) throw new ReportError(503, "EVIDENCE_UNAVAILABLE");
  const now = new Date();
  const sources = [...(catalog.publicEvidence?.sources ?? [])];
  const histories = new Map<string, IntelligenceHistory>();
  const api = createObservationApi(async () => catalog, () => now, async (pool, at, host) => {
    const history = await loadIntelligenceHistory(pool, at, host, { apiOnly: true, signal });
    sources.push(...(history.publicSources ?? []));
    histories.set(`${pool.chainId}:${pool.venue}:${pool.poolId}`, history);
    return history;
  });
  const externalPromise = lookupExternalSources({ chainId: request.chainId, tokenAddress: request.token, enableNetwork: request.external,
    // Injecting fetch bypasses legacy provider caches. A shared deadline also covers response bodies.
    fetchImpl: (url, init) => fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]) }) });
  const intel = await api.getMarketIntelligence(request.token, { chainId: request.chainId, poolId: request.poolId ?? undefined, venue: request.venue ?? undefined, marketSourcePolicy: "api-only", previewHost, marketLimit: 3 });
  const markets = intel.markets;
  if (!markets.length) throw new ReportError(503, "EVIDENCE_UNAVAILABLE");
  const exact = request.marketKey ? markets[0].market : null;
  const supportedWindow = request.window === "7d" ? null : markets[0].windows[request.window];
  const end = supportedWindow?.current.end ?? now.toISOString();
  const start = supportedWindow?.current.start ?? new Date(Date.parse(end) - INTEL_WINDOW_MS[request.window]).toISOString();
  const report: HostedDyorReport = {
    schemaVersion: HOSTED_DYOR_VERSION, status: "partial", generatedAt: now.toISOString(), chainId: request.chainId, tokenAddress: request.token, external: request.external,
    scope: { kind: exact ? "market" : "asset", asset: { chainId: request.chainId, address: request.token }, venue: request.venue, poolId: request.poolId, marketKey: request.marketKey,
      baseToken: exact?.baseToken ?? null, quoteToken: exact?.quoteToken ?? null, assetSide: exact?.assetSide ?? null,
      contributingMarkets: markets.map(m => ({ chainId: request.chainId, venue: m.market.venue as ReportRequest["venue"] & string, poolId: m.market.poolId, marketKey: m.market.key, baseToken: m.market.baseToken, quoteToken: m.market.quoteToken, assetSide: m.market.assetSide })),
      truncated: intel.marketsTruncated || Boolean(catalog.publicEvidence?.truncated), selectionPolicy: exact ? "Authoritative exact market lookup." : "Asset-level research: at most three related markets, base-side first then liquidity. This sample cannot establish exact-market answers or an exhaustive inventory." },
    requestedWindow: request.window, effectiveWindow: { id: request.window, start, end, completeness: "unknown", gaps: [] },
    sources, completeness: "partial", gaps: [], truncated: false, contradictions: [],
    limitations: [...new Set(markets.flatMap(m => m.limitations))],
    tokenIdentity: { ...unavailableSection("Identity unavailable."), name: markets[0].asset.name, symbol: markets[0].asset.symbol },
    marketSummary: { ...unavailableSection("Markets unavailable."), marketCount: markets.length },
    marketActivity: { ...unavailableSection("Complete window trade counts unavailable."), swapCount: null, buyCount: null, sellCount: null },
    liquidityActivity: unavailableSection("Liquidity evidence unavailable."), developerActivity: unavailableSection("Creator transfers and actions are not established."),
    walletActivity: unavailableSection("Wallet attribution or complete history is unavailable."), supplyActivity: unavailableSection("Complete supply distribution is unavailable."),
    holderIntelligence: unavailableSection("Complete holder census and concentration are unavailable."), recentChanges: unavailableSection("Comparable historical operands are unavailable."), externalPresence: unavailableSection("External evidence unavailable."),
    metrics: [], dataAvailability: {}, evidence: [],
  };
  const addEvidence = (value: Omit<HostedDyorReport["evidence"][number], "id">) => {
    // Retrieval time is deliberately excluded: unchanged source facts keep stable IDs.
    const fact = { ...value, retrievedAt: undefined };
    const id = `ev_${digest(fact)}`;
    if (!report.evidence.some(e => e.id === id)) report.evidence.push({ ...value, id });
    return id;
  };
  const claim = (section: HostedDyorReport["liquidityActivity"], topic: HostedClaim["topic"], text: string, ids: string[], evidenceQuality: HostedClaim["evidenceQuality"], freshnessDependent = false) => {
    if (!ids.length || evidenceQuality === "unavailable") return;
    section.claims.push({ text, topic, evidenceIds: ids, evidenceQuality, freshnessDependent, qualityReasons: [evidenceQuality === "high" ? "Authoritative exact identity or complete, timestamped operands." : "Bounded or incomplete source evidence; no completeness inference."] });
    section.availability = evidenceQuality === "high" && section.availability !== "partial" ? "available" : "partial";
    section.unavailableReason = section.availability === "partial" ? "Only the cited bounded observations are supported." : null;
  };
  for (const market of markets) {
    const identityId = addEvidence({ sourceType: "PAIRFI_INDEX", sourceName: request.chainId === 46630 ? "Native API exact identity" : "Discovery API exact identity", chainId: request.chainId, tokenAddress: request.token, marketKey: market.market.key, timestamp: null, retrievedAt: now.toISOString(), txHash: null, blockNumber: null, url: null,
      rawFact: "Authoritative market identity", structuredFact: { ...market.market }, completeness: "complete", evidenceQuality: "high", adapterVersion: ADAPTER });
    claim(report.tokenIdentity, "overview", `Asset ${request.token} belongs to chain ${request.chainId} and is the ${market.market.assetSide} asset in ${market.market.key}.`, [identityId], "high");
    claim(report.marketSummary, "markets", `Contributing market ${market.market.key} has base ${market.market.baseToken} and quote ${market.market.quoteToken}.`, [identityId], "high");
    const trades = histories.get(market.market.key)?.trades ?? [];
    for (const trade of trades.filter(t => Date.parse(t.timestamp) >= Date.parse(start) && Date.parse(t.timestamp) < Date.parse(end) && t.trader && ["BUY", "SELL"].includes(t.side)).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 6)) {
      const buy = market.market.assetSide === "base" ? trade.side === "BUY" : trade.side === "SELL";
      const eventId = addEvidence({ sourceType: "PAIRFI_INDEX", sourceName: request.chainId === 46630 ? "Native trades" : "Discovery swaps", chainId: request.chainId, tokenAddress: request.token, marketKey: market.market.key,
        timestamp: trade.timestamp, retrievedAt: new Date().toISOString(), txHash: trade.txHash, blockNumber: trade.blockNumber ?? null, url: null,
        rawFact: "Observed swap in a bounded sample", structuredFact: JSON.parse(JSON.stringify(trade)), completeness: "partial", evidenceQuality: "low", adapterVersion: ADAPTER });
      claim(report.walletActivity, buy ? "buyers" : "sellers", `Observed ${buy ? "buy-side" : "sell-side"} swap for ${request.token} by wallet ${trade.trader} in ${market.market.key} at ${trade.timestamp}, transaction ${trade.txHash}. This bounded sample does not establish full-window activity.`, [eventId], "low");
    }
    const refs = new Map(market.provenance.map(e => [e.id, e]));
    const mapped = new Map<string, string>();
    function mapMetric(metric: IntelligenceMetric): IntelligenceMetric {
      const ids = metric.evidenceIds.map(id => {
        if (mapped.has(id)) return mapped.get(id)!;
        const record = refs.get(id);
        if (!record) throw new ReportError(502, "INVALID_REPORT");
        const completeness = record.structuredFact.completeness === "complete" ? "complete" : "partial";
        const stable = addEvidence({ sourceType: record.sourceType, sourceName: record.sourceName, chainId: request.chainId, tokenAddress: request.token, marketKey: market.market.key,
          timestamp: validTime(record.timestamp), retrievedAt: now.toISOString(), txHash: record.txHash ?? (typeof record.structuredFact.txHash === "string" ? record.structuredFact.txHash : null), blockNumber: record.blockNumber ?? (typeof record.structuredFact.blockNumber === "string" ? record.structuredFact.blockNumber : null), url: record.url ?? null, rawFact: record.rawFact,
          structuredFact: JSON.parse(JSON.stringify(record.structuredFact)), completeness, evidenceQuality: completeness === "complete" ? "high" : "low", adapterVersion: "terminal-intelligence/1" });
        mapped.set(id, stable); return stable;
      });
      const incomplete = ids.some(id => report.evidence.find(e => e.id === id)?.completeness !== "complete");
      return { ...metric, evidenceIds: ids,
        confidence: metric.value !== null && incomplete ? "low" : metric.confidence,
        availability: metric.value !== null && incomplete ? "partial" : metric.availability };
    }
    const addMetric = (name: string, metric: IntelligenceMetric) => {
      const normalized = mapMetric(metric);
      report.metrics.push({ marketKey: market.market.key, name, metric: normalized });
      return normalized;
    };
    for (const [name, metric] of Object.entries(market.current)) addMetric(`current.${name}`, metric);
    const liquidity = report.metrics.find(r => r.marketKey === market.market.key && r.name === "current.liquidityUsd")!.metric;
    if (liquidity.value !== null && liquidity.freshness.status === "fresh") claim(report.liquidityActivity, "liquidity", `${market.market.key} reported liquidity of ${liquidity.value} USD as of ${liquidity.freshness.asOf}.`, liquidity.evidenceIds, liquidity.confidence, true);
    if (request.window !== "7d") {
      const window = market.windows[request.window];
      for (const [name, metric] of Object.entries(window.current.metrics)) addMetric(`window.${name}`, metric);
      for (const name of ["volumeUsd", "volumeQuote", "transactions", "priceUsd", "liquidityDeltaPct", "holders"] as const) {
        addMetric(`previous.${name}`, window.previous.metrics[name]);
        const change = addMetric(`change.${name}`, window.vsPrevious[name].percent);
        // A partial sample is not an equal-window comparison.
        if (change.value !== null && change.availability === "available" && change.freshness.status === "fresh") claim(report.recentChanges, "changes", `${market.market.key} ${name} changed ${change.value}% from ${window.previous.start}–${window.previous.end} to ${window.current.start}–${window.current.end}.`, change.evidenceIds, change.confidence, true);
      }
      for (const [name, topic] of [["buys", "buyers"], ["sells", "sellers"], ["transactions", "evidence"]] as const) {
        const metric = report.metrics.find(r => r.marketKey === market.market.key && r.name === `window.${name}`)!.metric;
        if (metric.value !== null && metric.availability === "available" && metric.freshness.status === "fresh") {
          claim(report.marketActivity, topic, `${market.market.key} recorded ${metric.value} ${name} in ${window.current.start}–${window.current.end}.`, metric.evidenceIds, metric.confidence, true);
          if (markets.length === 1) report.marketActivity[name === "buys" ? "buyCount" : name === "sells" ? "sellCount" : "swapCount"] = Number(metric.value);
        }
      }
    }
  }
  if (request.window === "7d") report.limitations.push("Seven-day comparisons are unavailable from the existing bounded Intelligence history.");
  if (report.scope.kind === "asset") report.limitations.push(report.scope.selectionPolicy);
  // Holder API describes only the native base asset. Never attach it to a quote-side request.
  const holderMarket = markets.find(m => request.chainId === 46630 && m.market.assetSide === "base");
  if (holderMarket) {
    const base = nativeApiBase()!;
    const holders = await sourceRead(() => nativeGet(base, `/api/pairs/${holderMarket.market.poolId}/holders?limit=50`, previewHost, process.env, signal)).then(payload => parseSource(z.object({ meta: z.object({ chainId: z.literal(46630) }), available: z.boolean(), totalSupply: z.string().regex(/^\d+(?:\.\d+)?$/), holders: z.array(z.object({ wallet: addressSchema, balance: z.string().regex(/^\d+(?:\.\d+)?$/) })).max(50) }), payload)).catch(error => { if (error instanceof ReportError && error.status === 502) throw error; return null; });
    sources.push(source("native-holder-sample", holders?.available ? "partial" : "unavailable", now, { completeness: holders?.available ? "partial" : "unavailable", truncated: holders?.holders.length === 50, reason: "Bounded holder sample, no snapshot timestamp or complete census; concentration and growth remain unavailable." }));
    if (holders?.available && holders.holders.length) {
      const id = addEvidence({ sourceType: "PAIRFI_INDEX", sourceName: "Native holder sample", chainId: request.chainId, tokenAddress: request.token, marketKey: holderMarket.market.key, timestamp: null, retrievedAt: now.toISOString(), txHash: null, blockNumber: null, url: null, rawFact: "Bounded public holder sample", structuredFact: { holders: holders.holders, totalSupply: holders.totalSupply }, completeness: "partial", evidenceQuality: "low", adapterVersion: ADAPTER });
      claim(report.supplyActivity, "supply", `Native returned a bounded sample of ${holders.holders.length} holder addresses; the full holder count and concentration are unknown.`, [id], "low");
    }
  }
  const external = await externalPromise;
  for (const [name, result] of Object.entries(external)) {
    const substantive = name !== "blockscout" || (external.blockscout.data !== null && [external.blockscout.data.name, external.blockscout.data.symbol, external.blockscout.data.decimals, external.blockscout.data.totalSupply, external.blockscout.data.verified, external.blockscout.data.creator].some(value => value !== null));
    const found = result.status === "FOUND" && result.data !== null && substantive;
    sources.push(source(`external:${name}`, !request.external && ["blockscout", "coingecko"].includes(name) ? "disabled" : found ? "partial" : "unavailable", now, { completeness: found ? "partial" : "unavailable", reason: found ? "Provider result has no source snapshot timestamp." : "External source not available for this request." }));
    if (found) {
      const id = addEvidence({ sourceType: ({ blockscout: "BLOCKSCOUT", coingecko: "COINGECKO", coinmarketcap: "COINMARKETCAP", x: "X", website: "PROJECT_WEBSITE", github: "GITHUB" } as const)[name as keyof typeof external], sourceName: name, chainId: request.chainId, tokenAddress: request.token, marketKey: null, timestamp: null, retrievedAt: now.toISOString(), txHash: null, blockNumber: null, url: result.url ?? null, rawFact: `${name} contract-address lookup`, structuredFact: JSON.parse(JSON.stringify(result.data)), completeness: "partial", evidenceQuality: "low", adapterVersion: ADAPTER });
      claim(report.externalPresence, "external", `${name} returned a record for the requested asset; current activity and sentiment are not established.`, [id], "low");
    }
  }
  sources.push(source("public-transfer-history", catalog.availability.transfers === "available" ? "partial" : "unavailable", now, { sourceTimestamp: catalog.transferCoverage?.coveredTo ?? null, completeness: catalog.transferCoverage?.historyComplete ? "complete" : "unknown", truncated: catalog.transferCoverage?.truncated ?? false, reason: "Transfer samples do not establish buys, accumulation, or wallet profitability." }));
  report.gaps = sources.filter(s => ["partial", "unavailable"].includes(s.status)).map(s => `${s.id}: ${s.reason ?? "Coverage is incomplete."}`);
  report.effectiveWindow.gaps = [...new Set(report.metrics.filter(m => m.name.startsWith("window.") && m.metric.value === null).map(m => `${m.marketKey}: ${m.name} unavailable.`))];
  if (request.window === "7d") report.effectiveWindow.gaps.push("Seven-day history unavailable.");
  report.effectiveWindow.completeness = report.effectiveWindow.gaps.length ? "unknown" : "partial";
  report.truncated = report.scope.truncated || sources.some(s => s.truncated);
  // Retain discrepancies between snapshot and history operands without choosing a narrative.
  for (const market of markets) for (const field of ["priceUsd", "priceQuote"] as const) {
    const snapshot = report.metrics.find(m => m.marketKey === market.market.key && m.name === `current.${field}`)?.metric;
    const historical = report.metrics.find(m => m.marketKey === market.market.key && m.name === `window.${field}`)?.metric;
    if (snapshot?.value && historical?.value && snapshot.freshness.asOf === historical.freshness.asOf && snapshot.value !== historical.value) report.contradictions.push(`${market.market.key}: ${field} snapshot and history disagree at ${snapshot.freshness.asOf}.`);
  }
  report.dataAvailability = { tokenIdentity: report.tokenIdentity.availability, markets: report.marketSummary.availability, marketActivity: report.marketActivity.availability, liquidityActivity: report.liquidityActivity.availability, holderConcentration: "unavailable", walletMetrics: report.walletActivity.availability, developerActivity: report.developerActivity.availability, recentChanges: report.recentChanges.availability, externalSentiment: "unavailable" };
  const serialized = JSON.stringify(report);
  for (const key of ["PAIRFI_AGENTS_API_TOKEN", "PAIRFI_NATIVE_API_TOKEN", "PAIRFI_DISCOVERY_API_TOKEN"]) {
    const secret = process.env[key];
    if (secret && serialized.includes(secret)) throw new ReportError(502, "INVALID_REPORT");
  }
  report.generatedAt = new Date().toISOString();
  return validateHostedDyorReport(report, request);
}
