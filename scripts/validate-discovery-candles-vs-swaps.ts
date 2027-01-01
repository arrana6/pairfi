/**
 * Read-only candle ↔ swap check for a throwaway or local Discovery database.
 *
 * Recomputes 5-minute metric buckets and 5m/1h candles from retained `DiscoveredSwap`
 * rows and compares them to `DiscoveryMetricBucket` and `DiscoveredCandle`. Terminal
 * windows (m5/h1) are built with `buildDiscoveryTerminalWindows` — no HTTP server.
 *
 * Not APPROVED ONE-SHOT. Does not start the indexer, DISCOVERY_ONCE, or any writer.
 * Post-ingest re-check on the AWS writer remains gated — see docs/market-terminal/OPS-GATED.md.
 *
 * Rules mirrored (not rewritten):
 *   - lib/discovery/live-storage.ts `commitLiveWindow` / `writeCandles`
 *     date_bin(interval '5 minutes', timestamp, timestamp '1970-01-01')
 *     candles only when derivedWrites(mode).candles && window.complete (mode = normal)
 *   - lib/discovery/candles.ts `bucketStartUtc` + `aggregateDiscoveryCandles`
 *   - lib/discovery/storage-policy.ts `derivedWrites` (swaps and candles iff mode = normal)
 *   - lib/discovery/terminal-metrics.ts `evaluateWindowCoverage` + `buildDiscoveryTerminalWindows`
 *     Incomplete coverage withholds volume (null). A 0 is only a measured zero when coverage
 *     is "complete". This script exits non-zero on incomplete coverage instead of printing 0.
 *
 * Empty catalog (no DiscoveredSwap rows, and no PAIRFI_CANDLE_VERIFY_MARKET_ID):
 *   stdout line `SKIP no DiscoveredSwap rows`, exit 0. That is not a match.
 *
 * Real comparison requirements (all must be true; do not invent a catalog):
 *   - Loopback PostgreSQL only. Hosted VERCEL=1 cannot open Discovery storage.
 *   - Database name pairfi_discovery, unless PAIRFI_CANDLE_VERIFY_ALLOW_TEST_DB=1
 *     on a loopback harness. The local `pairfi` database is not that catalog.
 *   - PAIRFI_TEST_DATABASE_URL or DISCOVERY_DATABASE_URL must already exist.
 *     This script does not create credentials or databases.
 *   - Retained DiscoveredSwap rows for at least one market, plus the derived
 *     DiscoveryMetricBucket and DiscoveredCandle rows those swaps should match.
 *   - Coverage must be complete for the compared windows. Incomplete coverage
 *     fails closed; it is not rewritten as a zero or a match.
 *   - SKIP on an empty catalog, including empty Discovery tables in `pairfi`,
 *     is not a candle-versus-swaps match.
 *
 * Exact decimals via parsePlain / cmpAbs. No float epsilon.
 * `DiscoveredCandle.volumeUsd` is numeric(38,6); the recomputed value is quantized to
 * scale 6 (half away from zero) before compare, matching the PostgreSQL column cast.
 * Every other compared number is exact.
 *
 * API spot-check (GET /markets/:id/candles and list `windows`) is a later ops step after
 * ingest. This process does not call HTTP and does not start a server.
 *
 * Run:
 *   node --import tsx scripts/validate-discovery-candles-vs-swaps.ts
 *
 * URL: PAIRFI_TEST_DATABASE_URL, else DISCOVERY_DATABASE_URL. Refuses if unset, if
 * VERCEL=1, if DISCOVERY_ONCE is set, if the URL equals DATABASE_URL /
 * PAIRFI_NATIVE_DATABASE_URL / AGENTS_DATABASE_URL, or if the host is not 127.0.0.1 or
 * localhost. Database name must be pairfi_discovery unless
 * PAIRFI_CANDLE_VERIFY_ALLOW_TEST_DB=1 (still loopback).
 */
import { Client } from "pg";
import { formatPlain, fromScaledInt, parsePlain, roundTo, cmpAbs, type PlainDec } from "@/lib/decimal-plain";
import { aggregateDiscoveryCandles, bucketStartUtc } from "@/lib/discovery/candles";
import { humanAmount, isUsdPegQuote } from "@/lib/discovery/pricing";
import {
  TERMINAL_WINDOW_REASONS,
  buildDiscoveryTerminalWindows,
  evaluateWindowCoverage,
  terminalWindowBounds,
  type TerminalBucketRow,
  type TerminalCandleRow,
} from "@/lib/discovery/terminal-metrics";
import type { DiscoveryCandleRecord, DiscoverySwapRecord, DiscoverySwapSide } from "@/lib/discovery/types";

const VOLUME_USD_SCALE = 6;
const FIVE_MIN_MS = 300_000;
const INTERVALS = ["5m", "1h"] as const;
type CandleInterval = (typeof INTERVALS)[number];

type Mismatch = { marketId: string; interval: string; bucketStart: string; reason: string };

type Target = { url: string; host: string; port: string; database: string };

type MarketMeta = {
  id: string;
  chainId: number;
  venueId: string;
  createdAtMs: number;
  metricsSinceMs: number | null;
  lastSwapAtMs: number | null;
  baseDecimals: number | null;
  quoteDecimals: number | null;
  quoteAddress: string;
  cursorSinceMs: number | null;
  cursorThroughMs: number | null;
};

type SwapRow = DiscoverySwapRecord & { binMs: number };

type StoredBucket = { marketId: string; openTimeMs: number; quoteAmount: string; trades: number; buys: number; sells: number };
type StoredCandle = {
  marketId: string;
  interval: string;
  openTimeMs: number;
  open: string;
  high: string;
  low: string;
  close: string;
  openUsd: string | null;
  highUsd: string | null;
  lowUsd: string | null;
  closeUsd: string | null;
  volumeBase: string;
  volumeQuote: string;
  volumeUsd: string | null;
  txCount: number;
  buyCount: number;
  sellCount: number;
};

const mismatches: Mismatch[] = [];
const notes: string[] = [];

function fail(row: Mismatch) {
  mismatches.push(row);
}

function usage(): string {
  return [
    "validate-discovery-candles-vs-swaps",
    "Read-only. Recomputes 5m buckets and 5m/1h candles from DiscoveredSwap.",
    "Does not insert, update, delete, or start the indexer or Discovery API.",
    "",
    "  node --import tsx scripts/validate-discovery-candles-vs-swaps.ts",
    "",
    "Env:",
    "  PAIRFI_TEST_DATABASE_URL          preferred connection URL",
    "  DISCOVERY_DATABASE_URL            used when the test URL is unset",
    "  PAIRFI_CANDLE_VERIFY_ALLOW_TEST_DB=1   allow a loopback DB name other than pairfi_discovery",
    "  PAIRFI_CANDLE_VERIFY_MARKET_ID    check one market id",
    "  PAIRFI_CANDLE_VERIFY_LIMIT        markets (default 20, max 100)",
    "  PAIRFI_CANDLE_VERIFY_MAX_SWAPS    per market (default 20000). Over the cap fails closed.",
    "  PAIRFI_CANDLE_VERIFY_NOW          ISO time for terminal windows (default: process clock)",
    "",
    "Exit: 0 pass, or SKIP when the catalog has no DiscoveredSwap rows.",
    "      SKIP is not a candle-versus-swaps match.",
    "      1 verification failure (mismatch, missing derived row, incomplete coverage, or missing catalog tables).",
    "      2 refused before connecting (unset URL, VERCEL, non-loopback, wrong database).",
  ].join("\n");
}

function refuse(message: string): never {
  console.error(`REFUSE ${message}`);
  process.exit(2);
}

function requiredInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) refuse(`${name} must be an integer`);
  const value = Number(raw.trim());
  if (value < min || value > max) refuse(`${name} must be between ${min} and ${max}`);
  return value;
}

function resolveNow(): Date {
  const raw = process.env.PAIRFI_CANDLE_VERIFY_NOW?.trim();
  if (!raw) return new Date();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) refuse("PAIRFI_CANDLE_VERIFY_NOW is not a valid time");
  return parsed;
}

function resolveTarget(): Target {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(usage());
    process.exit(0);
  }
  if (process.env.VERCEL === "1") {
    refuse("VERCEL=1 cannot open a Discovery database.");
  }
  if (process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true") {
    refuse("DISCOVERY_ONCE is set. Candle verify is read-only and must not share a gated ONE-SHOT env (OPS-GATED.md).");
  }
  const testUrl = process.env.PAIRFI_TEST_DATABASE_URL?.trim();
  const discoveryUrl = process.env.DISCOVERY_DATABASE_URL?.trim();
  const url = testUrl || discoveryUrl;
  if (!url) {
    refuse("PAIRFI_TEST_DATABASE_URL and DISCOVERY_DATABASE_URL are unset. No connection attempted.");
  }
  for (const name of ["DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL", "AGENTS_DATABASE_URL"] as const) {
    const other = process.env[name]?.trim();
    if (other && other === url) refuse(`connection URL equals ${name}.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    refuse("connection URL is not a valid URL.");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    refuse("connection URL must be a PostgreSQL URL.");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") {
    refuse(`host ${parsed.hostname || "(empty)"} is not loopback. Refusing to connect.`);
  }
  const database = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
  if (!database) refuse("connection URL has an empty database name.");
  const allowOther = process.env.PAIRFI_CANDLE_VERIFY_ALLOW_TEST_DB === "1";
  if (database !== "pairfi_discovery" && !allowOther) {
    refuse(`database name is ${database}. Expected pairfi_discovery, or set PAIRFI_CANDLE_VERIFY_ALLOW_TEST_DB=1 for a loopback harness database.`);
  }
  return { url, host, port: parsed.port || "5432", database };
}

function decimalsEqual(left: string | null, right: string | null): boolean {
  if (left == null || right == null) return left === right;
  const a = parsePlain(left);
  const b = parsePlain(right);
  if (!a || !b) return false;
  if (a.neg !== b.neg) return a.unscaled === 0n && b.unscaled === 0n;
  return cmpAbs(a, b) === 0;
}

function quantize(value: string, scale: number): string | null {
  const parsed = parsePlain(value);
  if (!parsed) return null;
  return formatPlain(roundTo(parsed, scale), { maxFrac: scale, minFrac: 0, grouping: false, stripTrailing: true });
}

function parseIntegerDecimal(value: string): bigint | null {
  const parsed: PlainDec | null = parsePlain(value);
  if (!parsed) return null;
  const factor = parsed.scale > 0 ? 10n ** BigInt(parsed.scale) : 1n;
  if (parsed.unscaled % factor !== 0n) return null;
  const whole = parsed.unscaled / factor;
  return parsed.neg ? -whole : whole;
}

function formatRawQuote(raw: bigint, decimals: number): string {
  return formatPlain(fromScaledInt(raw, decimals), { maxFrac: decimals, minFrac: 0, grouping: false, stripTrailing: true });
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function asInt(value: unknown, label: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isInteger(n)) throw new Error(`${label} is not an integer`);
  return n;
}

function asMs(value: unknown, label: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(n)) throw new Error(`${label} is not a timestamp`);
  return n;
}

function nullableMs(value: unknown): number | null {
  if (value == null) return null;
  const n = typeof value === "string" || typeof value === "number" ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

async function main() {
  const target = resolveTarget();
  const now = resolveNow();
  const marketFilter = process.env.PAIRFI_CANDLE_VERIFY_MARKET_ID?.trim() || null;
  const limit = requiredInt("PAIRFI_CANDLE_VERIFY_LIMIT", 20, 1, 100);
  const maxSwaps = requiredInt("PAIRFI_CANDLE_VERIFY_MAX_SWAPS", 20_000, 1, 100_000);

  const client = new Client({
    connectionString: target.url,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
    application_name: "pairfi_candle_verify_ro",
    options: "-c timezone=UTC -c default_transaction_read_only=on",
  });
  await client.connect();
  try {
    await client.query("SET TIME ZONE 'UTC'");
    await client.query("BEGIN READ ONLY");
    const gate = await client.query<{ ro: string; tz: string }>("SELECT current_setting('transaction_read_only') AS ro, current_setting('TimeZone') AS tz");
    if (gate.rows[0]?.ro !== "on" || gate.rows[0]?.tz !== "UTC") {
      throw new Error(`session is not read-only UTC (transaction_read_only=${gate.rows[0]?.ro}, TimeZone=${gate.rows[0]?.tz})`);
    }
    const identity = await client.query<{ db: string }>("SELECT current_database() AS db");
    if (identity.rows[0]?.db !== target.database) {
      throw new Error(`connected to ${identity.rows[0]?.db}, expected ${target.database}`);
    }
    const tables = await client.query<{ swaps: string | null; markets: string | null; candles: string | null; buckets: string | null }>(
      `SELECT to_regclass('"DiscoveredSwap"') AS swaps,
              to_regclass('"DiscoveredMarket"') AS markets,
              to_regclass('"DiscoveredCandle"') AS candles,
              to_regclass('"DiscoveryMetricBucket"') AS buckets`,
    );
    const missing = (["swaps", "markets", "candles", "buckets"] as const).filter((name) => !tables.rows[0]?.[name]);
    if (missing.length) {
      throw new Error(`Discovery catalog tables missing: ${missing.join(", ")}. This is not a candle-versus-swaps match.`);
    }
    const code = await verify(client, target, now, marketFilter, limit, maxSwaps);
    await client.query("COMMIT");
    process.exitCode = code;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* already closed */ }
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

async function verify(client: Client, target: Target, now: Date, marketFilter: string | null, limit: number, maxSwaps: number): Promise<number> {
  const counted = await client.query<{ marketId: string; n: string }>(
    `SELECT "marketId", count(*)::text AS n
     FROM "DiscoveredSwap"
     WHERE ($1::text IS NULL OR "marketId" = $1)
     GROUP BY 1
     ORDER BY 1
     LIMIT $2`,
    [marketFilter, limit],
  );
  console.log(`database=${target.database} host=${target.host} port=${target.port} read_only=on timezone=UTC`);
  console.log(`now=${now.toISOString()} intervals=5m,1h`);
  console.log("NOTE API spot-check is later ops work. This script does not call HTTP and does not start a server.");

  if (counted.rows.length === 0) {
    if (marketFilter) {
      fail({ marketId: marketFilter, interval: "-", bucketStart: "-", reason: "no DiscoveredSwap rows for the requested market; nothing to verify" });
      return finish();
    }
    const markets = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM "DiscoveredMarket"`);
    console.log("SKIP no DiscoveredSwap rows");
    console.log(`NOTE catalog markets=${markets.rows[0]?.n ?? "unknown"}; retained swaps=0`);
    console.log("NOTE SKIP is not a candle-versus-swaps match. A match requires retained DiscoveredSwap rows and complete coverage.");
    console.log("RESULT SKIP");
    return 0;
  }

  const oversized = counted.rows.filter((row) => Number(row.n) > maxSwaps);
  const marketIds = counted.rows.filter((row) => Number(row.n) <= maxSwaps).map((row) => row.marketId);
  for (const row of oversized) {
    fail({
      marketId: row.marketId,
      interval: "-",
      bucketStart: "-",
      reason: `DiscoveredSwap count ${row.n} exceeds PAIRFI_CANDLE_VERIFY_MAX_SWAPS=${maxSwaps}; refusing to sample`,
    });
  }
  if (marketIds.length === 0) return finish();

  const metas = await loadMarkets(client, marketIds);
  const swaps = await loadSwaps(client, marketIds);
  const buckets = await loadBuckets(client, marketIds);
  const candles = await loadCandles(client, marketIds);

  let bucketsPass = 0;
  let bucketsFail = 0;
  let candlesPass = 0;
  let candlesFail = 0;
  let windowsPass = 0;
  let windowsFail = 0;
  for (const id of marketIds) {
    const meta = metas.get(id);
    if (!meta) {
      fail({ marketId: id, interval: "-", bucketStart: "-", reason: "DiscoveredSwap rows have no DiscoveredMarket row" });
      continue;
    }
    const marketSwaps = swaps.get(id) ?? [];
    const before = mismatches.length;
    const result = compareMarket(meta, marketSwaps, buckets.get(id) ?? [], candles.get(id) ?? [], now);
    bucketsPass += result.bucketsPass;
    bucketsFail += result.bucketsFail;
    candlesPass += result.candlesPass;
    candlesFail += result.candlesFail;
    windowsPass += result.windowsPass;
    windowsFail += result.windowsFail;
    console.log(`market=${id} swaps=${marketSwaps.length} new_mismatches=${mismatches.length - before}`);
  }

  console.log(`markets_checked=${marketIds.length} markets_with_swaps_seen=${counted.rows.length}`);
  console.log(`buckets_pass=${bucketsPass} buckets_fail=${bucketsFail}`);
  console.log(`candles_pass=${candlesPass} candles_fail=${candlesFail}`);
  console.log(`terminal_windows_pass=${windowsPass} terminal_windows_fail=${windowsFail}`);
  console.log("tolerance=exact parsePlain/cmpAbs; volumeUsd quantized to numeric(38,6) half away from zero; no float epsilon");
  return finish();
}

function finish(): number {
  for (const note of [...new Set(notes)]) console.log(`NOTE ${note}`);
  const shown = mismatches.slice(0, 15);
  for (const row of shown) {
    console.log(`MISMATCH market=${row.marketId} interval=${row.interval} bucket=${row.bucketStart} reason=${row.reason}`);
  }
  if (mismatches.length > shown.length) console.log(`MISMATCH ... ${mismatches.length - shown.length} more`);
  if (mismatches.length > 0) {
    console.log(`RESULT FAIL mismatches=${mismatches.length}`);
    return 1;
  }
  console.log("RESULT PASS");
  return 0;
}

async function loadMarkets(client: Client, ids: string[]): Promise<Map<string, MarketMeta>> {
  const result = await client.query<{
    id: string;
    chainId: number;
    venueId: string;
    createdAtMs: string;
    metricsSinceMs: string | null;
    lastSwapAtMs: string | null;
    baseDecimals: number | null;
    quoteDecimals: number | null;
    quoteAddress: string;
    cursorSinceMs: string | null;
    cursorThroughMs: string | null;
  }>(
    `SELECT m.id, m."chainId", m."venueId",
        (extract(epoch FROM m."createdAt") * 1000)::bigint::text AS "createdAtMs",
        (extract(epoch FROM m."metricsSince") * 1000)::bigint::text AS "metricsSinceMs",
        (extract(epoch FROM m."lastSwapAt") * 1000)::bigint::text AS "lastSwapAtMs",
        b.decimals AS "baseDecimals",
        q.decimals AS "quoteDecimals",
        q."normalizedAddress" AS "quoteAddress",
        (extract(epoch FROM c.since) * 1000)::bigint::text AS "cursorSinceMs",
        (extract(epoch FROM c.through) * 1000)::bigint::text AS "cursorThroughMs"
     FROM "DiscoveredMarket" m
     JOIN "DiscoveredAsset" b ON b.id = m."baseAssetId"
     JOIN "DiscoveredAsset" q ON q.id = m."quoteAssetId"
     LEFT JOIN "DiscoveryMetricCursor" c ON c.id = (m."chainId"::text || ':' || m."venueId")
     WHERE m.id = ANY($1::text[])`,
    [ids],
  );
  const map = new Map<string, MarketMeta>();
  for (const row of result.rows) {
    map.set(row.id, {
      id: row.id,
      chainId: asInt(row.chainId, "chainId"),
      venueId: row.venueId,
      createdAtMs: asMs(row.createdAtMs, "createdAt"),
      metricsSinceMs: nullableMs(row.metricsSinceMs),
      lastSwapAtMs: nullableMs(row.lastSwapAtMs),
      baseDecimals: row.baseDecimals,
      quoteDecimals: row.quoteDecimals,
      quoteAddress: row.quoteAddress,
      cursorSinceMs: nullableMs(row.cursorSinceMs),
      cursorThroughMs: nullableMs(row.cursorThroughMs),
    });
  }
  return map;
}

async function loadSwaps(client: Client, ids: string[]): Promise<Map<string, SwapRow[]>> {
  const result = await client.query<{
    id: string;
    marketId: string;
    txHash: string;
    logIndex: number;
    blockNumber: string;
    timestampMs: string;
    binMs: string;
    trader: string | null;
    sender: string | null;
    amount0: string;
    amount1: string;
    baseAmount: string;
    quoteAmount: string;
    priceQuote: string;
    priceUsd: string | null;
    side: string;
    sqrtPriceX96: string | null;
    liquidity: string | null;
  }>(
    `SELECT s.id, s."marketId", s."txHash", s."logIndex", s."blockNumber"::text AS "blockNumber",
        (extract(epoch FROM s.timestamp) * 1000)::bigint::text AS "timestampMs",
        (extract(epoch FROM date_bin(interval '5 minutes', s.timestamp, timestamp '1970-01-01')) * 1000)::bigint::text AS "binMs",
        s.trader, s.sender,
        s.amount0::text AS amount0, s.amount1::text AS amount1,
        s."baseAmount"::text AS "baseAmount", s."quoteAmount"::text AS "quoteAmount",
        s."priceQuote"::text AS "priceQuote", s."priceUsd"::text AS "priceUsd",
        s.side, s."sqrtPriceX96", s.liquidity
     FROM "DiscoveredSwap" s
     WHERE s."marketId" = ANY($1::text[])
     ORDER BY s."blockNumber", s."logIndex", s.id`,
    [ids],
  );
  const map = new Map<string, SwapRow[]>();
  for (const row of result.rows) {
    const timestampMs = asMs(row.timestampMs, "swap timestamp");
    const binMs = asMs(row.binMs, "date_bin");
    const jsBin = bucketStartUtc(new Date(timestampMs), "5m");
    const swap: SwapRow = {
      id: row.id,
      marketId: row.marketId,
      txHash: row.txHash,
      logIndex: asInt(row.logIndex, "logIndex"),
      blockNumber: BigInt(row.blockNumber),
      timestamp: new Date(timestampMs),
      trader: row.trader,
      sender: row.sender,
      amount0: row.amount0,
      amount1: row.amount1,
      baseAmount: row.baseAmount,
      quoteAmount: row.quoteAmount,
      priceQuote: row.priceQuote,
      priceUsd: row.priceUsd,
      side: row.side as DiscoverySwapSide,
      sqrtPriceX96: row.sqrtPriceX96,
      liquidity: row.liquidity,
      binMs,
    };
    if (!jsBin || jsBin.getTime() !== binMs) {
      fail({
        marketId: row.marketId,
        interval: "5m",
        bucketStart: jsBin ? iso(jsBin.getTime()) : "-",
        reason: `date_bin 5 minutes (${iso(binMs)}) diverges from bucketStartUtc (${jsBin ? iso(jsBin.getTime()) : "null"}) for swap ${row.id}`,
      });
    }
    const list = map.get(row.marketId) ?? [];
    list.push(swap);
    map.set(row.marketId, list);
  }
  return map;
}

async function loadBuckets(client: Client, ids: string[]): Promise<Map<string, StoredBucket[]>> {
  const result = await client.query<{
    marketId: string;
    openTimeMs: string;
    quoteAmount: string;
    trades: number;
    buys: number;
    sells: number;
  }>(
    `SELECT "marketId",
        (extract(epoch FROM "openTime") * 1000)::bigint::text AS "openTimeMs",
        "quoteAmount"::text AS "quoteAmount", trades, buys, sells
     FROM "DiscoveryMetricBucket"
     WHERE "marketId" = ANY($1::text[])`,
    [ids],
  );
  const map = new Map<string, StoredBucket[]>();
  for (const row of result.rows) {
    const list = map.get(row.marketId) ?? [];
    list.push({
      marketId: row.marketId,
      openTimeMs: asMs(row.openTimeMs, "bucket openTime"),
      quoteAmount: row.quoteAmount,
      trades: asInt(row.trades, "trades"),
      buys: asInt(row.buys, "buys"),
      sells: asInt(row.sells, "sells"),
    });
    map.set(row.marketId, list);
  }
  return map;
}

async function loadCandles(client: Client, ids: string[]): Promise<Map<string, StoredCandle[]>> {
  const result = await client.query<{
    marketId: string;
    interval: string;
    openTimeMs: string;
    open: string;
    high: string;
    low: string;
    close: string;
    openUsd: string | null;
    highUsd: string | null;
    lowUsd: string | null;
    closeUsd: string | null;
    volumeBase: string;
    volumeQuote: string;
    volumeUsd: string | null;
    txCount: number;
    buyCount: number;
    sellCount: number;
  }>(
    `SELECT "marketId", interval,
        (extract(epoch FROM "openTime") * 1000)::bigint::text AS "openTimeMs",
        open::text AS open, high::text AS high, low::text AS low, close::text AS close,
        "openUsd"::text AS "openUsd", "highUsd"::text AS "highUsd", "lowUsd"::text AS "lowUsd", "closeUsd"::text AS "closeUsd",
        "volumeBase"::text AS "volumeBase", "volumeQuote"::text AS "volumeQuote", "volumeUsd"::text AS "volumeUsd",
        "txCount", "buyCount", "sellCount"
     FROM "DiscoveredCandle"
     WHERE "marketId" = ANY($1::text[]) AND interval IN ('5m', '1h')`,
    [ids],
  );
  const map = new Map<string, StoredCandle[]>();
  for (const row of result.rows) {
    const list = map.get(row.marketId) ?? [];
    list.push({
      ...row,
      openTimeMs: asMs(row.openTimeMs, "candle openTime"),
      txCount: asInt(row.txCount, "txCount"),
      buyCount: asInt(row.buyCount, "buyCount"),
      sellCount: asInt(row.sellCount, "sellCount"),
    });
    map.set(row.marketId, list);
  }
  return map;
}

function coverageInput(meta: MarketMeta) {
  return {
    metricsSinceMs: meta.metricsSinceMs,
    cursorSinceMs: meta.cursorSinceMs,
    cursorThroughMs: meta.cursorThroughMs,
  };
}

function compareMarket(meta: MarketMeta, swaps: SwapRow[], storedBuckets: StoredBucket[], storedCandles: StoredCandle[], now: Date) {
  let bucketsPass = 0;
  let bucketsFail = 0;
  let candlesPass = 0;
  let candlesFail = 0;
  let windowsPass = 0;
  let windowsFail = 0;
  const certified: SwapRow[] = [];
  const byBin = new Map<number, SwapRow[]>();
  for (const swap of swaps) {
    const list = byBin.get(swap.binMs) ?? [];
    list.push(swap);
    byBin.set(swap.binMs, list);
  }
  const divergent = mismatches.some((row) => row.marketId === meta.id && row.reason.includes("diverges from bucketStartUtc"));
  if (divergent) {
    return { bucketsPass, bucketsFail, candlesPass, candlesFail, windowsPass, windowsFail };
  }

  for (const [binMs, group] of byBin) {
    const covered = evaluateWindowCoverage(binMs, binMs + FIVE_MIN_MS, coverageInput(meta), meta.createdAtMs);
    if (covered.coverage !== "complete") {
      fail({
        marketId: meta.id,
        interval: "5m",
        bucketStart: iso(binMs),
        reason: `uncertified bucket (${covered.coverage}): ${covered.reason ?? "no coverage reason"}; ${group.length} retained swaps; volumes withheld, not zero`,
      });
      bucketsFail += 1;
      continue;
    }
    certified.push(...group);
    const expected = sumBucket(group);
    const stored = storedBuckets.find((row) => row.openTimeMs === binMs);
    if (!expected) {
      fail({ marketId: meta.id, interval: "5m", bucketStart: iso(binMs), reason: "retained swap quoteAmount is not an integer; refusing to invent a bucket" });
      bucketsFail += 1;
      continue;
    }
    if (!stored) {
      fail({ marketId: meta.id, interval: "5m", bucketStart: iso(binMs), reason: `missing DiscoveryMetricBucket for ${expected.trades} retained swaps in a complete normal window` });
      bucketsFail += 1;
      continue;
    }
    const storedRaw = parseIntegerDecimal(stored.quoteAmount);
    const same = storedRaw === expected.raw && stored.trades === expected.trades && stored.buys === expected.buys && stored.sells === expected.sells;
    if (!same) {
      fail({
        marketId: meta.id,
        interval: "5m",
        bucketStart: iso(binMs),
        reason: `DiscoveryMetricBucket mismatch expected quote=${expected.raw} trades=${expected.trades} buys=${expected.buys} sells=${expected.sells}; stored quote=${stored.quoteAmount} trades=${stored.trades} buys=${stored.buys} sells=${stored.sells}`,
      });
      bucketsFail += 1;
    } else {
      bucketsPass += 1;
    }
  }

  const certifiedBins = new Set(certified.map((swap) => swap.binMs));
  if (certifiedBins.size > 0) {
    const minBin = Math.min(...certifiedBins);
    const maxBin = Math.max(...certifiedBins);
    for (const stored of storedBuckets) {
      if (stored.openTimeMs < minBin || stored.openTimeMs > maxBin) continue;
      if (certifiedBins.has(stored.openTimeMs)) continue;
      fail({
        marketId: meta.id,
        interval: "5m",
        bucketStart: iso(stored.openTimeMs),
        reason: "DiscoveryMetricBucket inside the retained certified span has no DiscoveredSwap rows",
      });
      bucketsFail += 1;
    }
    const outside = storedBuckets.filter((row) => row.openTimeMs < minBin || row.openTimeMs > maxBin).length;
    if (outside > 0) notes.push(`${meta.id} stored DiscoveryMetricBucket rows outside retained certified swaps: ${outside} (not compared; raw retention can drop swaps first)`);
  }

  const decimalsKnown = meta.baseDecimals != null && meta.quoteDecimals != null;
  const unreadable = certified.find((swap) => parseIntegerDecimal(swap.baseAmount) == null || parseIntegerDecimal(swap.quoteAmount) == null);
  if (!decimalsKnown && certified.length > 0) {
    notes.push(`${meta.id} SKIP candles: base or quote decimals are null, so writeCandles does not emit candles`);
  } else if (unreadable) {
    fail({ marketId: meta.id, interval: "5m", bucketStart: iso(unreadable.binMs), reason: `swap ${unreadable.id} amount is not an integer; refusing to invent candle volume` });
    candlesFail += 1;
  } else if (certified.length > 0) {
    const baseRaw = (swap: DiscoverySwapRecord) => parseIntegerDecimal(swap.baseAmount) as bigint;
    const quoteRaw = (swap: DiscoverySwapRecord) => parseIntegerDecimal(swap.quoteAmount) as bigint;
    const volumeFor = (swap: DiscoverySwapRecord) => ({
      base: humanAmount(baseRaw(swap), meta.baseDecimals) ?? "0",
      quote: humanAmount(quoteRaw(swap), meta.quoteDecimals) ?? "0",
      usd: isUsdPegQuote(meta.quoteAddress) ? humanAmount(quoteRaw(swap), meta.quoteDecimals) : null,
    });
    for (const interval of INTERVALS) {
      const expected = aggregateDiscoveryCandles(certified, interval, volumeFor);
      const stored = storedCandles.filter((row) => row.interval === interval);
      const counts = compareCandles(meta.id, interval, expected, stored);
      candlesPass += counts.pass;
      candlesFail += counts.fail;
    }
  }

  const windows = compareTerminal(meta, certified, storedBuckets, storedCandles, now);
  windowsPass += windows.pass;
  windowsFail += windows.fail;
  return { bucketsPass, bucketsFail, candlesPass, candlesFail, windowsPass, windowsFail };
}

function sumBucket(group: SwapRow[]): { raw: bigint; trades: number; buys: number; sells: number } | null {
  let raw = 0n;
  let buys = 0;
  let sells = 0;
  for (const swap of group) {
    const quote = parseIntegerDecimal(swap.quoteAmount);
    if (quote == null) return null;
    raw += quote;
    if (swap.side === "BUY") buys += 1;
    if (swap.side === "SELL") sells += 1;
  }
  return { raw, trades: group.length, buys, sells };
}

function compareCandles(marketId: string, interval: CandleInterval, expected: DiscoveryCandleRecord[], stored: StoredCandle[]) {
  let pass = 0;
  let failCount = 0;
  const expectedKeys = new Set(expected.map((row) => row.openTime.getTime()));
  for (const candle of expected) {
    const openTimeMs = candle.openTime.getTime();
    const row = stored.find((item) => item.openTimeMs === openTimeMs);
    if (!row) {
      fail({ marketId, interval, bucketStart: iso(openTimeMs), reason: "missing DiscoveredCandle for retained swaps in a complete normal window" });
      failCount += 1;
      continue;
    }
    const reason = candleDiff(candle, row);
    if (reason) {
      fail({ marketId, interval, bucketStart: iso(openTimeMs), reason });
      failCount += 1;
    } else {
      pass += 1;
    }
  }
  if (expected.length > 0) {
    const minOpen = Math.min(...expectedKeys);
    const maxOpen = Math.max(...expectedKeys);
    for (const row of stored) {
      if (row.openTimeMs < minOpen || row.openTimeMs > maxOpen) continue;
      if (expectedKeys.has(row.openTimeMs)) continue;
      fail({ marketId, interval, bucketStart: iso(row.openTimeMs), reason: "DiscoveredCandle inside the retained certified span has no recomputed swaps" });
      failCount += 1;
    }
    const outside = stored.filter((row) => row.openTimeMs < minOpen || row.openTimeMs > maxOpen).length;
    if (outside > 0) notes.push(`${marketId} stored ${interval} candles outside retained certified swaps: ${outside} (not compared)`);
  }
  return { pass, fail: failCount };
}

function candleDiff(expected: DiscoveryCandleRecord, stored: StoredCandle): string | null {
  const expectedUsd = expected.volumeUsd == null ? null : quantize(expected.volumeUsd, VOLUME_USD_SCALE);
  const fields: Array<[string, string | null, string | null]> = [
    ["open", expected.open, stored.open],
    ["high", expected.high, stored.high],
    ["low", expected.low, stored.low],
    ["close", expected.close, stored.close],
    ["openUsd", expected.openUsd, stored.openUsd],
    ["highUsd", expected.highUsd, stored.highUsd],
    ["lowUsd", expected.lowUsd, stored.lowUsd],
    ["closeUsd", expected.closeUsd, stored.closeUsd],
    ["volumeBase", expected.volumeBase, stored.volumeBase],
    ["volumeQuote", expected.volumeQuote, stored.volumeQuote],
    ["volumeUsd", expectedUsd, stored.volumeUsd],
  ];
  const bad = fields.filter(([, left, right]) => !decimalsEqual(left, right)).map(([name, left, right]) => `${name} expected=${left} stored=${right}`);
  if (stored.txCount !== expected.txCount) bad.push(`txCount expected=${expected.txCount} stored=${stored.txCount}`);
  if (stored.buyCount !== expected.buyCount) bad.push(`buyCount expected=${expected.buyCount} stored=${stored.buyCount}`);
  if (stored.sellCount !== expected.sellCount) bad.push(`sellCount expected=${expected.sellCount} stored=${stored.sellCount}`);
  return bad.length ? bad.join("; ") : null;
}

function compareTerminal(meta: MarketMeta, certified: SwapRow[], storedBuckets: StoredBucket[], storedCandles: StoredCandle[], now: Date) {
  let pass = 0;
  let failCount = 0;
  const bounds = terminalWindowBounds(now);
  const input = {
    createdAtMs: meta.createdAtMs,
    lastSwapAtMs: meta.lastSwapAtMs,
    quote: { decimals: meta.quoteDecimals, isUsdStable: isUsdPegQuote(meta.quoteAddress) },
    coverage: coverageInput(meta),
    buckets: storedBuckets.map((row): TerminalBucketRow => ({
      openTimeMs: row.openTimeMs,
      quoteAmount: canonicalInteger(row.quoteAmount),
      trades: row.trades,
      buys: row.buys,
      sells: row.sells,
    })),
    candles: storedCandles.filter((row) => row.interval === "5m").map((row): TerminalCandleRow => ({
      openTimeMs: row.openTimeMs,
      open: row.open,
      close: row.close,
    })),
  };
  let built;
  try {
    built = buildDiscoveryTerminalWindows(input, now);
  } catch (error) {
    fail({ marketId: meta.id, interval: "windows", bucketStart: "-", reason: `terminal window builder failed: ${error instanceof Error ? error.message : String(error)}` });
    return { pass, fail: 2 };
  }
  for (const key of ["m5", "h1"] as const) {
    const window = built.windows[key];
    const start = bounds[key].startMs;
    const end = bounds[key].endMs;
    const label = `${key} [${iso(start)}, ${iso(end)})`;
    if (window.coverage !== "complete") {
      const invented = (["trades", "buys", "sells", "volumeQuote", "volumeUsd"] as const).filter((name) => window[name] != null);
      const extra = invented.length ? `; invented ${invented.join(",")}=${invented.map((name) => String(window[name])).join(",")}` : "";
      fail({
        marketId: meta.id,
        interval: key,
        bucketStart: iso(start),
        reason: `${label} coverage=${window.coverage}: ${window.reason ?? "no reason"}; volume withheld, not zero${extra}`,
      });
      failCount += 1;
      continue;
    }
    const sums = sumCertifiedInWindow(certified, start, end);
    if (!sums) {
      fail({ marketId: meta.id, interval: key, bucketStart: iso(start), reason: `${label} retained quoteAmount is not an integer` });
      failCount += 1;
      continue;
    }
    if (window.trades !== sums.trades || window.buys !== sums.buys || window.sells !== sums.sells) {
      fail({
        marketId: meta.id,
        interval: key,
        bucketStart: iso(start),
        reason: `${label} terminal counts trades=${window.trades} buys=${window.buys} sells=${window.sells}; retained swaps trades=${sums.trades} buys=${sums.buys} sells=${sums.sells}`,
      });
      failCount += 1;
      continue;
    }
    if (sums.raw < 0n) {
      fail({ marketId: meta.id, interval: key, bucketStart: iso(start), reason: `${label} quote sum is negative; terminal-metrics withholds invalid rows rather than a number` });
      failCount += 1;
      continue;
    }
    const decimals = meta.quoteDecimals;
    const usable = decimals != null && Number.isInteger(decimals) && decimals >= 0 && decimals <= 36;
    if (!usable) {
      if (window.volumeQuote != null) {
        fail({ marketId: meta.id, interval: key, bucketStart: iso(start), reason: `${label} volumeQuote=${window.volumeQuote} but quote decimals are unknown` });
        failCount += 1;
        continue;
      }
    } else if (!decimalsEqual(window.volumeQuote, formatRawQuote(sums.raw, decimals!))) {
      fail({
        marketId: meta.id,
        interval: key,
        bucketStart: iso(start),
        reason: `${label} volumeQuote=${window.volumeQuote} expected=${formatRawQuote(sums.raw, decimals!)}`,
      });
      failCount += 1;
      continue;
    }
    if (isUsdPegQuote(meta.quoteAddress)) {
      if (!decimalsEqual(window.volumeUsd, window.volumeQuote)) {
        fail({ marketId: meta.id, interval: key, bucketStart: iso(start), reason: `${label} USD-stable volumeUsd=${window.volumeUsd} volumeQuote=${window.volumeQuote}` });
        failCount += 1;
        continue;
      }
    } else if (window.volumeUsd != null) {
      fail({ marketId: meta.id, interval: key, bucketStart: iso(start), reason: `${label} volumeUsd=${window.volumeUsd} for a non-USD quote` });
      failCount += 1;
      continue;
    }
    if (sums.trades === 0) {
      notes.push(`${meta.id} ${key} measured zero (${TERMINAL_WINDOW_REASONS.noTrades})`);
    } else if (window.priceChangeReason === TERMINAL_WINDOW_REASONS.candlesMissing) {
      fail({ marketId: meta.id, interval: key, bucketStart: iso(start), reason: `${label} ${TERMINAL_WINDOW_REASONS.candlesMissing}` });
      failCount += 1;
      continue;
    }
    pass += 1;
  }
  return { pass, fail: failCount };
}

function canonicalInteger(value: string): string {
  const parsed = parseIntegerDecimal(value);
  return parsed == null ? value.trim() : parsed.toString();
}

function sumCertifiedInWindow(swaps: SwapRow[], start: number, end: number): { raw: bigint; trades: number; buys: number; sells: number } | null {
  const bins = new Map<number, SwapRow[]>();
  for (const swap of swaps) {
    if (swap.binMs < start || swap.binMs >= end) continue;
    const list = bins.get(swap.binMs) ?? [];
    list.push(swap);
    bins.set(swap.binMs, list);
  }
  let raw = 0n;
  let trades = 0;
  let buys = 0;
  let sells = 0;
  for (const group of bins.values()) {
    const summed = sumBucket(group);
    if (!summed) return null;
    raw += summed.raw;
    trades += summed.trades;
    buys += summed.buys;
    sells += summed.sells;
  }
  return { raw, trades, buys, sells };
}

void main();
