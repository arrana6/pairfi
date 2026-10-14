import { source } from "@/lib/agents/live/dyor/report-sources";
import { loadApiHistory } from "@/lib/agents/live/dyor/report-history";
import { nativeApiBase, nativeGet } from "@/lib/agents/live/native-catalog";
import type { PoolObservation } from "@/lib/agents/observations/types";
import { marketKey } from "@/lib/discovery/identity";
import { oracleConfigured } from "@/lib/discovery/remote";
import type { IntelligenceCandle, IntelligenceHistory, IntelligenceSnapshot, IntelligenceTrade } from "./types";

export function emptyIntelligenceHistory(reason?: string): IntelligenceHistory {
  return { candles: [], snapshots: [], trades: [], tradeCoverage: null, limitations: reason ? [reason] : [] };
}

/** Bounded reads of existing storage/transports. No ingestion, RPC scan, persistence or provider hierarchy. */
export async function loadIntelligenceHistory(pool: PoolObservation, now: Date, previewHost = "", options: { apiOnly?: boolean; signal?: AbortSignal } = {}): Promise<IntelligenceHistory> {
  if (options.apiOnly) {
    const market = await loadApiHistory(pool, now, previewHost, options.signal);
    const stored = await observationHistory(pool, now).catch(() => emptyIntelligenceHistory("Stored observation history unavailable."));
    const storedTimes = [...stored.snapshots.map(row => row.timestamp), ...(stored.holderSnapshots ?? []).map(row => row.capturedAt)].sort();
    const storedSource = source(`${pool.chainId}:${pool.venue}:${pool.poolId}:agents-snapshots`, storedTimes.length ? "partial" : "unavailable", now, {
      sourceTimestamp: storedTimes.at(-1) ?? null, completeness: storedTimes.length ? "partial" : "unavailable", reason: "Optional public observation snapshots; underlying index freshness is not certified." });
    return { ...market, publicSources: [...(market.publicSources ?? []), storedSource], snapshots: [...market.snapshots, ...stored.snapshots], holderSnapshots: stored.holderSnapshots, limitations: [...market.limitations, ...stored.limitations] };
  }
  const [market, stored] = await Promise.all([
    (pool.sourceType === "PAIRFI_NATIVE" ? nativeHistory(pool, previewHost) : discoveryHistory(pool)).catch(() => emptyIntelligenceHistory("Market history source unavailable.")),
    observationHistory(pool, now).catch(() => emptyIntelligenceHistory("Stored observation history unavailable.")),
  ]);
  return { ...market, snapshots: [...market.snapshots, ...stored.snapshots], holderSnapshots: stored.holderSnapshots,
    limitations: [...market.limitations, ...stored.limitations] };
}

async function discoveryHistory(pool: PoolObservation): Promise<IntelligenceHistory> {
  const history = emptyIntelligenceHistory();
  const key = marketKey(pool.chainId, pool.venue, pool.poolId);
  if (oracleConfigured()) {
    const { getDiscoveryCandles, getDiscoverySwaps } = await import("@/lib/discovery/queries");
    // Existing remote contract does not certify candle completeness or explicitly denominate `v` in USD.
    // Do not reinterpret quote volume as USD, nor rebuild the discovery API to obtain it.
    const results = await Promise.allSettled([
      getDiscoveryCandles(pool.chainId, pool.venue, pool.poolId, "5m", 61),
      getDiscoveryCandles(pool.chainId, pool.venue, pool.poolId, "1h", 121),
      getDiscoverySwaps(pool.chainId, pool.venue, pool.poolId, null, 50),
    ]);
    for (const [i, result] of results.entries()) {
      if (result.status === "rejected") { history.limitations.push(`Discovery history read ${i} unavailable.`); continue; }
      if ("candles" in result.value) {
        for (const row of result.value.candles) history.candles.push({ id: `${key}:${i}:${row.t}`, timestamp: row.t, source: "DiscoveredCandle", completeness: "partial",
          intervalMs: i === 0 ? 300_000 : 3_600_000, openUsd: row.oUsd, closeUsd: row.cUsd, openQuote: row.o, closeQuote: row.c, volumeQuote: row.volumeQuote, volumeUsd: null, transactions: row.n, buys: row.buyCount, sells: row.sellCount });
      } else {
        history.trades.push(...result.value.swaps.map(row => ({ id: row.id, timestamp: row.timestamp, source: "DiscoveredSwap", completeness: "partial" as const, txHash: row.txHash, logIndex: row.logIndex, trader: row.trader, side: row.side })));
      }
    }
    history.limitations.push("Remote discovery history is partial; USD volume and complete trader coverage are not certified by the existing API.");
    return history;
  }
  const { prisma } = await import("@/lib/db");
  const results = await Promise.allSettled([
    prisma.discoveredCandle.findMany({ where: { marketId: key, interval: "5m" }, orderBy: { openTime: "desc" }, take: 61 }),
    prisma.discoveredCandle.findMany({ where: { marketId: key, interval: "1h" }, orderBy: { openTime: "desc" }, take: 121 }),
    prisma.discoveredSwap.findMany({ where: { marketId: key }, orderBy: [{ timestamp: "desc" }, { logIndex: "desc" }], take: 1000 }),
    prisma.liquiditySnapshot.findMany({ where: { marketId: key }, orderBy: { timestamp: "desc" }, take: 1000 }),
  ]);
  // The existing metric watermark covers compact metrics, not retained candles/swaps. Do not use it to certify them.
  for (const i of [0, 1] as const) {
    const result = results[i];
    if (result.status === "fulfilled") history.candles.push(...result.value.map(row => ({ id: `${key}:${row.interval}:${row.openTime.toISOString()}`, timestamp: row.openTime.toISOString(), source: "DiscoveredCandle", completeness: "partial" as const,
      intervalMs: i === 0 ? 300_000 : 3_600_000, openUsd: row.openUsd?.toFixed() ?? null, closeUsd: row.closeUsd?.toFixed() ?? null, volumeUsd: row.volumeUsd?.toFixed() ?? null,
      openQuote: row.open.toFixed(), closeQuote: row.close.toFixed(), volumeQuote: row.volumeQuote.toFixed(),
      buys: row.buyCount, sells: row.sellCount, transactions: row.txCount })));
    else history.limitations.push(`Discovery candle interval ${i} unavailable.`);
  }
  if (results[2].status === "fulfilled") history.trades = results[2].value.map(row => ({ id: row.id, timestamp: row.timestamp.toISOString(), source: "DiscoveredSwap", completeness: "partial", txHash: row.txHash, logIndex: row.logIndex, trader: row.trader, side: row.side }));
  else history.limitations.push("Discovery swaps unavailable.");
  if (results[3].status === "fulfilled") history.snapshots = results[3].value.map(row => ({ id: row.id, timestamp: row.timestamp.toISOString(), source: "LiquiditySnapshot", completeness: "complete", priceUsd: null, liquidityUsd: row.liquidityUsd?.toFixed() ?? null }));
  else history.limitations.push("Liquidity snapshots unavailable.");
  history.limitations.push("Retained discovery candles/swaps have no continuous coverage certificate; derived totals remain partial.");
  return history;
}

function object(value: unknown): Record<string, unknown> { return value && typeof value === "object" ? value as Record<string, unknown> : {}; }
function text(value: unknown): string | null { return typeof value === "string" && value.length > 0 ? value : null; }
function number(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }

/** Thin client of the existing Native API and its PriceSnapshot chart contract. */
async function nativeHistory(pool: PoolObservation, previewHost: string): Promise<IntelligenceHistory> {
  const history = emptyIntelligenceHistory();
  const base = nativeApiBase();
  if (!base) return emptyIntelligenceHistory("Native API history unavailable.");
  const pair = encodeURIComponent(pool.poolId);
  const results = await Promise.allSettled([
    nativeGet(base, `/api/pairs/${pair}/chart?bucket=5m&limit=61`, previewHost, process.env),
    nativeGet(base, `/api/pairs/${pair}/chart?bucket=1h&limit=121`, previewHost, process.env),
    nativeGet(base, `/api/pairs/${pair}/trades?limit=500`, previewHost, process.env),
  ]);
  for (const i of [0, 1] as const) {
    const result = results[i];
    if (result.status === "rejected") { history.limitations.push(`Native chart interval ${i} unavailable.`); continue; }
    const payload = object(result.value);
    if (!Array.isArray(payload.candles)) { history.limitations.push("Native chart payload unavailable."); continue; }
    const intervalMs = i === 0 ? 300_000 : 3_600_000;
    for (const value of payload.candles.slice(0, 1000)) {
      const row = object(value), timestamp = text(row.t);
      if (!timestamp || !Number.isFinite(Date.parse(timestamp))) continue;
      const completeness = payload.history === "complete" ? "complete" as const : "partial" as const;
      const id = `${pool.poolId}:${i}:${timestamp}`;
      const candle: IntelligenceCandle = { id, timestamp, source: "PriceSnapshot", completeness, intervalMs, openUsd: text(row.oUsd), closeUsd: Number(row.cUsd) > 0 ? text(row.cUsd) : null, openQuote: text(row.o), closeQuote: text(row.c), volumeUsd: text(row.v), transactions: number(row.n), buys: null, sells: null };
      history.candles.push(candle);
      // Snapshot values describe the bucket close. Legacy zero-liquidity defaults do not establish a zero TVL.
      const snapshot: IntelligenceSnapshot = { id, timestamp: new Date(Date.parse(timestamp) + intervalMs).toISOString(), source: "PriceSnapshot.close", completeness,
        priceUsd: Number(row.cUsd) > 0 ? text(row.cUsd) : null, liquidityUsd: Number(row.liq) > 0 ? text(row.liq) : null };
      history.snapshots.push(snapshot);
    }
  }
  if (results[2].status === "fulfilled") {
    const payload = object(results[2].value);
    if (Array.isArray(payload.trades)) history.trades = payload.trades.slice(0, 500).flatMap(value => {
      const row = object(value), timestamp = text(row.timestamp), txHash = text(row.txHash), logIndex = number(row.logIndex);
      if (!timestamp || !txHash || logIndex == null) return [];
      return [{ id: text(row.id) ?? `${txHash}:${logIndex}`, timestamp, source: "Trade", completeness: "partial", txHash, logIndex, trader: text(row.wallet), side: text(row.side) ?? "UNKNOWN" } satisfies IntelligenceTrade];
    });
  } else history.limitations.push("Native trades unavailable.");
  history.limitations.push("Native charts expose USD close, not necessarily USD open. Legacy zero-liquidity defaults remain unavailable.");
  return history;
}

async function observationHistory(pool: PoolObservation, now: Date): Promise<IntelligenceHistory> {
  if (!process.env.AGENTS_DATABASE_URL) return emptyIntelligenceHistory("Agents snapshot storage is not configured.");
  const { agentsDatabase } = await import("@/lib/agents/db");
  const db = agentsDatabase();
  const observedAt = { gte: new Date(now.getTime() - 121 * 3_600_000), lte: now };
  const [pools, assets] = await Promise.all([
    db.poolObservation.findMany({ where: { chainId: pool.chainId, poolId: pool.poolId, venue: pool.venue, baseToken: pool.baseToken, quoteToken: pool.quoteToken, observedAt }, orderBy: { observedAt: "desc" }, take: 1000 }),
    db.assetObservation.findMany({ where: { chainId: pool.chainId, token: { in: [pool.baseToken, pool.quoteToken] }, observedAt }, orderBy: { observedAt: "desc" }, take: 1000 }),
  ]);
  return { ...emptyIntelligenceHistory(),
    snapshots: pools.map(row => ({ id: row.id, timestamp: row.observedAt.toISOString(), source: "PoolObservation", completeness: "partial", priceUsd: row.priceUsd?.toFixed() ?? null, liquidityUsd: row.liquidityUsd?.toFixed() ?? null })),
    holderSnapshots: assets.filter(row => row.holderCount != null).map(row => ({ source: "AssetObservation", chainId: row.chainId, tokenAddress: row.token, capturedAt: row.observedAt.toISOString(), holderCount: row.holderCount, completeness: "partial", top10Concentration: null, top20Concentration: null })),
    limitations: ["Stored observation timestamps are sample times; their underlying index freshness is not certified."] };
}
