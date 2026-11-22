/**
 * Server-only reader for the Layer 1 terminal window metrics (contract: terminal-metrics.ts).
 *
 * One grouped, parameterised, READ-ONLY statement fetches, for up to ~50 markets at once, each
 * market's metrics watermark, its venue's metrics cursor, its metric buckets and its 5-minute candles
 * for the last hour. Both read paths use it through `readTerminalWindows`:
 *   - local:  lib/discovery/queries-local.ts   (Prisma `$queryRaw`)
 *   - hosted: scripts/discovery-api/queries.ts (node-postgres via `sqlRows`)
 * Rows are mapped by the pure builders, so both paths return identical `windows` / `freshness`.
 *
 * Driver neutrality: numbers that could arrive as strings are read with `finiteOrNull`, timestamps
 * leave SQL as epoch milliseconds (float8) and JSON columns are accepted parsed or as text.
 * Only `Prisma.sql` and `Prisma.join` are used, the two helpers the hosted bundle provides.
 */
import { Prisma } from "@/lib/generated/prisma/client";
import { isUsdPegQuote } from "./pricing";
import {
  TERMINAL_WINDOW_REASONS,
  buildDiscoveryTerminalWindows,
  terminalWindowBounds,
  unavailableDiscoveryTerminalWindows,
  type DiscoveryMarketWindowMetrics,
  type TerminalBucketRow,
  type TerminalCandleRow,
} from "./terminal-metrics";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord } from "./types";

/** Appears at the head of the statement so slow-query logs and tests can recognise it. */
export const TERMINAL_WINDOWS_QUERY_TAG = "layer1:terminal-windows";

/** One row per market, exactly as the statement returns it (driver-neutral, validated on read). */
export type TerminalWindowsRow = {
  id: string;
  metricsSinceMs: unknown;
  cursorSinceMs: unknown;
  cursorThroughMs: unknown;
  /** jsonb: [[openTimeMs, quoteAmountText, trades, buys, sells], ...] ascending by open time. */
  buckets: unknown;
  /** jsonb: [[openTimeMs, openText, closeText], ...] ascending by open time. */
  candles: unknown;
};

export type TerminalSqlRunner = (sql: Prisma.Sql) => Promise<TerminalWindowsRow[]>;

export type TerminalWindowMarket = Pick<DiscoveryMarketRecord, "id" | "quoteAssetId" | "createdAt" | "lastSwapAt">;
export type TerminalWindowAsset = Pick<DiscoveryAssetRecord, "decimals" | "normalizedAddress">;

/**
 * The grouped statement. Window edges are the h1 window [start, end); the m5 window is its last
 * bucket. Candles are the 5m rows inside [start, end) plus the single latest 5m candle opened before
 * `start` (the reference price for the h1 window and, when the hour has no earlier candle, for m5).
 * `ids` must be non-empty.
 */
export function terminalWindowsQuery(ids: readonly string[], now: Date | number): Prisma.Sql {
  const { h1 } = terminalWindowBounds(now);
  const start = new Date(h1.startMs);
  const end = new Date(h1.endMs);
  return Prisma.sql`/* layer1:terminal-windows */
    SELECT m.id,
      (extract(epoch FROM m."metricsSince") * 1000)::float8 AS "metricsSinceMs",
      (extract(epoch FROM c.since) * 1000)::float8 AS "cursorSinceMs",
      (extract(epoch FROM c.through) * 1000)::float8 AS "cursorThroughMs",
      (SELECT coalesce(jsonb_agg(jsonb_build_array(
          (extract(epoch FROM b."openTime") * 1000)::float8, b."quoteAmount"::text, b.trades, b.buys, b.sells
        ) ORDER BY b."openTime"), '[]'::jsonb)
        FROM "DiscoveryMetricBucket" b
        WHERE b."marketId" = m.id AND b."openTime" >= ${start} AND b."openTime" < ${end}) AS buckets,
      (SELECT coalesce(jsonb_agg(jsonb_build_array(
          (extract(epoch FROM k."openTime") * 1000)::float8, k."open"::text, k."close"::text
        ) ORDER BY k."openTime"), '[]'::jsonb)
        FROM (
          (SELECT x."openTime", x."open", x."close" FROM "DiscoveredCandle" x
            WHERE x."marketId" = m.id AND x."interval" = '5m' AND x."openTime" >= ${start} AND x."openTime" < ${end})
          UNION ALL
          (SELECT y."openTime", y."open", y."close" FROM "DiscoveredCandle" y
            WHERE y."marketId" = m.id AND y."interval" = '5m' AND y."openTime" < ${start}
            ORDER BY y."openTime" DESC LIMIT 1)
        ) k) AS candles
    FROM "DiscoveredMarket" m
    LEFT JOIN "DiscoveryMetricCursor" c ON c.id = (m."chainId"::text || ':' || m."venueId")
    WHERE m.id IN (${Prisma.join(ids)})`;
}

const finiteOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value
    : typeof value === "bigint" ? Number(value)
    : typeof value === "string" && value.trim() !== "" ? Number(value)
    : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

function jsonArray(value: unknown): unknown[] | null {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return null; }
  }
  return Array.isArray(parsed) ? parsed : null;
}

function parseBuckets(value: unknown): TerminalBucketRow[] | null {
  const rows = jsonArray(value);
  if (!rows) return null;
  const out: TerminalBucketRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) return null;
    const openTimeMs = finiteOrNull(row[0]);
    const trades = finiteOrNull(row[2]);
    const buys = finiteOrNull(row[3]);
    const sells = finiteOrNull(row[4]);
    if (openTimeMs === null || typeof row[1] !== "string" || trades === null || buys === null || sells === null) return null;
    out.push({ openTimeMs, quoteAmount: row[1], trades, buys, sells });
  }
  return out;
}

function parseCandles(value: unknown): TerminalCandleRow[] | null {
  const rows = jsonArray(value);
  if (!rows) return null;
  const out: TerminalCandleRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 3) return null;
    const openTimeMs = finiteOrNull(row[0]);
    if (openTimeMs === null || typeof row[1] !== "string" || typeof row[2] !== "string") return null;
    out.push({ openTimeMs, open: row[1], close: row[2] });
  }
  return out;
}

/**
 * Pure mapping from statement rows to per-market `windows` + `freshness`. A market with no row, or
 * with unreadable cells, is reported "unavailable" with a reason; never as zeros.
 */
export function terminalWindowsForMarkets(
  rows: readonly TerminalWindowsRow[],
  markets: readonly TerminalWindowMarket[],
  assets: ReadonlyMap<string, TerminalWindowAsset>,
  now: Date | number,
): Map<string, DiscoveryMarketWindowMetrics> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const result = new Map<string, DiscoveryMarketWindowMetrics>();
  for (const market of markets) {
    if (result.has(market.id)) continue;
    const lastSwapAtMs = market.lastSwapAt ? market.lastSwapAt.getTime() : null;
    const row = byId.get(market.id);
    if (!row) {
      result.set(market.id, unavailableDiscoveryTerminalWindows(now, TERMINAL_WINDOW_REASONS.readFailed, lastSwapAtMs));
      continue;
    }
    const buckets = parseBuckets(row.buckets);
    const candles = parseCandles(row.candles);
    if (!buckets || !candles) {
      result.set(market.id, unavailableDiscoveryTerminalWindows(now, TERMINAL_WINDOW_REASONS.invalidRows, lastSwapAtMs));
      continue;
    }
    const quote = assets.get(market.quoteAssetId);
    result.set(market.id, buildDiscoveryTerminalWindows({
      createdAtMs: market.createdAt.getTime(),
      lastSwapAtMs,
      quote: { decimals: quote?.decimals ?? null, isUsdStable: quote ? isUsdPegQuote(quote.normalizedAddress) : false },
      coverage: {
        metricsSinceMs: finiteOrNull(row.metricsSinceMs),
        cursorSinceMs: finiteOrNull(row.cursorSinceMs),
        cursorThroughMs: finiteOrNull(row.cursorThroughMs),
      },
      buckets,
      candles,
    }, now));
  }
  return result;
}

/**
 * Runs the one grouped statement for `markets` and maps it. A failing read degrades to
 * "unavailable" windows (logged, never zeros) instead of failing the whole list or detail
 * response: the 24h metrics and the market rows themselves do not depend on this read. Callers on
 * a single transaction (the hosted service) must issue this LAST, because a failed statement
 * aborts the transaction for anything that follows.
 */
export async function readTerminalWindows(
  run: TerminalSqlRunner,
  markets: readonly TerminalWindowMarket[],
  assets: ReadonlyMap<string, TerminalWindowAsset>,
  now: Date | number,
): Promise<Map<string, DiscoveryMarketWindowMetrics>> {
  const ids = [...new Set(markets.map((market) => market.id))];
  if (!ids.length) return new Map();
  let rows: TerminalWindowsRow[];
  try {
    rows = await run(terminalWindowsQuery(ids, now));
  } catch {
    console.error(JSON.stringify({ error: "terminal_windows_unavailable" }));
    return new Map(markets.map((market) => [
      market.id,
      unavailableDiscoveryTerminalWindows(now, TERMINAL_WINDOW_REASONS.readFailed, market.lastSwapAt ? market.lastSwapAt.getTime() : null),
    ]));
  }
  return terminalWindowsForMarkets(rows, markets, assets, now);
}
