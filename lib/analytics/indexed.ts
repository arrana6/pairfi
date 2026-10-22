import { prisma } from "@/lib/db";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { INDEXED_ANALYTICS_SQL } from "./indexed-query";
import { applyFreshness, DEFAULT_INDEXER_STALE_SECONDS, indexerFreshness, scope, type AnalyticsBoards, type IndexerFreshness, type MetricCoverage } from "./coverage";

export type IndexedGroup = {
  marketCount: number; volume24hUsd: number | null; volumeCovered: number; liquidityUsd: number | null; liquidityCovered: number;
};
export type IndexedAggregate = {
  totals: { markets: number; tokens: number; volume24hUsd: number | null; volumeCovered: number; volumeTotalUsd: number; tvlUsd: number | null;
    liquidityCovered: number; relativeCovered: number; indexedTrades: number };
  retained: { traders: number; trades: number; firstTradeAt: string | null; lastTradeAt: string | null };
  quoteAssets: number;
  lifecycle: AnalyticsBoards["lifecycle"];
  byQuote: AnalyticsBoards["byQuote"];
  relative: AnalyticsBoards["relative"];
  categories: (IndexedGroup & { type: string; assetCount: number })[];
  narratives: (IndexedGroup & { slug: string; name: string; description: string | null; index24h: number | null; indexCovered: number })[];
  freshness?: IndexerFreshness;
};

export const INDEXED_UNIVERSE = "All non-hidden markets in the current factory index";
export function indexedScope(window: string, included: number, total = included, classification: MetricCoverage["classification"] = "GLOBAL", note?: string) {
  return scope(classification, "PairFi indexer", INDEXED_UNIVERSE, window, included, total, note);
}

export function indexedBoards(raw: IndexedAggregate): AnalyticsBoards {
  const n = raw.totals.markets;
  const retained = indexedScope("Retained trade history", raw.retained.trades, raw.totals.indexedTrades, "RETENTION_LIMITED",
    `Observed trades: ${raw.retained.firstTradeAt ?? "none"} to ${raw.retained.lastTradeAt ?? "none"}. Retention start and ingestion completeness are not verified.`);
  retained.completeness = raw.retained.trades === 0 && raw.totals.indexedTrades > 0 ? "unavailable" : "unknown";
  const volume = indexedScope("24h retained trades", raw.totals.volumeCovered, n, "RETENTION_LIMITED", "Sum of retained trades within 24h; full window is not verified. Markets with known activity but no retained trades are excluded.");
  volume.completeness = raw.totals.volume24hUsd === null ? "unavailable" : "unknown";
  return {
    lifecycle: raw.lifecycle, byQuote: raw.byQuote, relative: raw.relative, freshness: raw.freshness,
    metrics: applyFreshness({
      markets: indexedScope("Current indexed state", n), tokens: indexedScope("Current indexed state", n),
      quoteAssets: { ...indexedScope("Current registry", raw.quoteAssets), universe: "All active indexed quote assets" },
      volume24hUsd: volume,
      volumeTotalUsd: indexedScope("Cumulative indexed events", n, n, "GLOBAL", "Sum of indexed counters; pre-index history is not asserted."),
      tvlUsd: indexedScope("Latest indexed valuation", raw.totals.liquidityCovered, n, "SOURCE_LIMITED", "Sum of available valuations; unpriced reserves are excluded."),
      traders: retained, lifecycle: indexedScope("Current indexed state", n), byQuote: indexedScope("Current indexed state", n),
      relative: indexedScope("24h; start observation within 5m before cutoff", raw.totals.relativeCovered, n, "RETENTION_LIMITED", "Top 8 across all eligible indexed markets. Missing/short history is excluded; latest indexed prices may lag."),
      quoteHealth: { ...indexedScope("Latest indexed registry/oracle state", raw.quoteAssets, raw.quoteAssets, "SOURCE_LIMITED"), universe: "Active indexed quote assets" },
      discoveryLists: indexedScope("Current state / 24h", Math.min(n, 500), n, "SAMPLED", "Trending uses up to 500 candidates; display lists are bounded."),
    }, raw.freshness),
  };
}

/**
 * Checkpoint and every aggregate are read by ONE SQL statement. PostgreSQL gives a statement a single
 * MVCC snapshot even under READ COMMITTED, so the checkpoint (and freshness) always describes the exact
 * state the totals were computed from; a concurrent indexer commit is either wholly visible or not at all.
 * MVCC reads take no row locks, so indexer writes are never blocked. The statement runs in a short
 * READ ONLY transaction with a local statement_timeout so it can neither write nor linger.
 */
export const INDEXED_SNAPSHOT_SQL = `SELECT
  (SELECT row_to_json(c) FROM (SELECT "lastBlock"::text AS "lastBlock", "chainId", factory, "updatedAt" AT TIME ZONE 'UTC' AS "updatedAt" FROM "IndexerState" WHERE id = 1) c) AS checkpoint,
  agg.* FROM (${INDEXED_ANALYTICS_SQL}) agg`;
export const ANALYTICS_SNAPSHOT_TIMEOUT_MS = 3000;

type SnapshotCheckpoint = { lastBlock: string; chainId: number; factory: string; updatedAt: string };

export async function getIndexedAnalytics(): Promise<IndexedAggregate> {
  const { factory } = loadDeployment(activeChain.id);
  if (!factory) throw new Error("Analytics unavailable: the current factory is not configured.");
  const now = new Date();
  const [, , rows] = await prisma.$transaction([
    prisma.$executeRawUnsafe("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"),
    prisma.$executeRawUnsafe(`SET LOCAL statement_timeout = ${ANALYTICS_SNAPSHOT_TIMEOUT_MS}`),
    prisma.$queryRawUnsafe<(IndexedAggregate & { checkpoint: SnapshotCheckpoint | null })[]>(INDEXED_SNAPSHOT_SQL, now),
  ]);
  const row = rows[0];
  if (!row) throw new Error("Analytics aggregate unavailable");
  const { checkpoint, ...raw } = row;
  if (!checkpoint) throw new Error("Analytics unavailable: no indexer checkpoint has been recorded.");
  // Live-factory identity is checked against the checkpoint from the same snapshot as the totals.
  if (checkpoint.chainId !== activeChain.id || !checkpoint.factory || checkpoint.factory.toLowerCase() !== factory.toLowerCase()) {
    throw new Error("Analytics unavailable: the index does not match the current factory.");
  }
  const configured = Number(process.env.PAIRFI_INDEXER_STALE_SECONDS);
  const staleAfter = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_INDEXER_STALE_SECONDS;
  return { ...raw, freshness: indexerFreshness(checkpoint.lastBlock, new Date(checkpoint.updatedAt), now, staleAfter) };
}
