/**
 * Layer 1 Discovery contract tests: terminal window metrics (5m / 1h), list semantics
 * (`sort=new` vs `new=1`), candle intervals, pool-address search, and local/hosted shape identity.
 *
 * Deterministic. No database, no network, no hosted service, no secrets: fixtures are inline, the
 * local read path runs against a fake Prisma client, the hosted read path against a fake
 * node-postgres client, and the clock is pinned. SQL is verified ONLY by asserting the generated
 * text and parameters; it is not executed against PostgreSQL by this script.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getAddress } from "viem";
import type { PoolClient } from "pg";
import { NextRequest } from "next/server";
import { DISCOVERY_CHART_INTERVALS } from "@/lib/discovery/storage-policy";
import { USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { homeCatalogQuery } from "@/lib/home/catalog-query";
import {
  isMoversBoard,
  isTerminalBoard,
  rankableH1ChangePct,
  terminalVenueArgs,
} from "@/lib/discovery/terminal-boards";
import { screenerVenueParam } from "@/components/terminal/market-screener-model";
import { metricCoverageSql, metricWindow } from "@/lib/discovery/rolling-metrics";
import { INTELLIGENCE_WINDOWS } from "@/lib/intel/terminal/types";
import {
  LEGACY_CHART_INTERVALS,
  TERMINAL_BUCKET_MS,
  TERMINAL_CHART_INTERVALS,
  TERMINAL_WINDOW_MS,
  TERMINAL_WINDOW_REASONS as REASON,
  buildDiscoveryFreshness,
  buildDiscoveryTerminalWindows,
  evaluateWindowCoverage,
  isLegacyChartInterval,
  isTerminalChartInterval,
  terminalWindowBounds,
  terminalWindowEndMs,
  unavailableDiscoveryTerminalWindows,
  windowAvailability,
  type DiscoveryTerminalWindows,
  type DiscoveryWindowMetrics,
  type TerminalBucketRow,
  type TerminalCandleRow,
  type TerminalCoverageInput,
  type TerminalWindowInput,
} from "@/lib/discovery/terminal-metrics";
import {
  TERMINAL_WINDOWS_QUERY_TAG,
  readTerminalWindows,
  terminalWindowsForMarkets,
  terminalWindowsQuery,
  type TerminalWindowsRow,
} from "@/lib/discovery/terminal-metrics-sql";
import {
  DISCOVERY_LIST_SORTS,
  isDiscoveryListSort,
  marketView,
  poolAddressForms,
  searchDiscovery,
  wantsNewMarketsFilter,
  type DiscoveryMarketView,
} from "@/lib/discovery/view";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord, DiscoveryVenueRecord } from "@/lib/discovery/types";
import type { DiscoveryMarketRow, DiscoveryStatus } from "@/hooks/use-api";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

/* ----------------------------------------------------------------------------------------- */
/* Time and builders                                                                          */
/* ----------------------------------------------------------------------------------------- */

const FIVE = 300_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-07T12:07:31.250Z");
const END = Date.parse("2026-11-07T12:05:00.000Z"); // floor(NOW / 5 min) * 5 min
const M5 = END - FIVE; // 12:00, the m5 window start
const H1 = END - HOUR; // 11:05, the h1 window start
const iso = (ms: number) => new Date(ms).toISOString();

const FULL: TerminalCoverageInput = { metricsSinceMs: H1 - 2 * HOUR, cursorSinceMs: H1 - 3 * HOUR, cursorThroughMs: END + 90_000 };
const NO_COVERAGE: TerminalCoverageInput = { metricsSinceMs: null, cursorSinceMs: null, cursorThroughMs: null };

function input(over: Partial<TerminalWindowInput> = {}): TerminalWindowInput {
  return {
    createdAtMs: H1 - 48 * HOUR,
    lastSwapAtMs: M5 + 60_000,
    quote: { decimals: 6, isUsdStable: true },
    coverage: FULL,
    buckets: [],
    candles: [],
    ...over,
  };
}
const build = (over?: Partial<TerminalWindowInput>, now = NOW) => buildDiscoveryTerminalWindows(input(over), now);
const bucket = (openTimeMs: number, quoteAmount: string, trades = 1, buys = 1, sells = 0): TerminalBucketRow => ({ openTimeMs, quoteAmount, trades, buys, sells });
const candle = (openTimeMs: number, open: string, close: string): TerminalCandleRow => ({ openTimeMs, open, close });

/* ----------------------------------------------------------------------------------------- */
/* 1. Chart intervals and window geometry                                                     */
/* ----------------------------------------------------------------------------------------- */

function testChartIntervals() {
  assert.deepEqual([...TERMINAL_CHART_INTERVALS], ["5m", "1h"]);
  for (const ok of ["5m", "1h"]) assert.equal(isTerminalChartInterval(ok), true, ok);
  for (const bad of ["1d", "15m", "4h", "1m", "1w", "", "5M", " 5m", "5m ", null, undefined, 5, {}]) assert.equal(isTerminalChartInterval(bad), false, String(bad));
  // The terminal intervals must be ones the indexer persists (storage-policy.ts decides that; it is not edited here).
  for (const interval of TERMINAL_CHART_INTERVALS) assert.ok((DISCOVERY_CHART_INTERVALS as readonly string[]).includes(interval), interval);
  // "1d" is a documented temporary exception, never part of the terminal contract.
  assert.deepEqual([...LEGACY_CHART_INTERVALS], ["1d"]);
  assert.equal(isLegacyChartInterval("1d"), true);
  assert.equal(isLegacyChartInterval("5m"), false);
  assert.equal(isTerminalChartInterval("1d"), false);
}

function testWindowGeometry() {
  assert.equal(TERMINAL_BUCKET_MS, 300_000);
  assert.equal(TERMINAL_WINDOW_MS.m5, INTELLIGENCE_WINDOWS["5m"]);
  assert.equal(TERMINAL_WINDOW_MS.h1, INTELLIGENCE_WINDOWS["1h"]);
  assert.equal(TERMINAL_WINDOW_MS.m5, TERMINAL_BUCKET_MS, "m5 is exactly one bucket");
  assert.equal(TERMINAL_WINDOW_MS.h1, 12 * TERMINAL_BUCKET_MS, "h1 is exactly twelve buckets");
  const bounds = terminalWindowBounds(NOW);
  assert.deepEqual(bounds.m5, { key: "m5", startMs: M5, endMs: END });
  assert.deepEqual(bounds.h1, { key: "h1", startMs: H1, endMs: END });
  // Same closed-bucket boundary as the 24h metrics, at and around every edge.
  for (const t of [END - 1, END, END + 1, END + FIVE - 1, END + FIVE, NOW, Date.parse("2026-01-01T00:00:00.000Z"), Date.parse("2026-12-31T23:59:59.999Z")]) {
    assert.equal(terminalWindowEndMs(t), metricWindow(new Date(t)).end.getTime(), String(t));
    assert.equal(terminalWindowEndMs(new Date(t)), terminalWindowEndMs(t));
    assert.equal(terminalWindowEndMs(t) % FIVE, 0);
    assert.ok(terminalWindowEndMs(t) <= t && t - terminalWindowEndMs(t) < FIVE);
  }
  // A "now" that lands exactly on a boundary closes the bucket that just ended.
  assert.equal(terminalWindowEndMs(END), END);
  assert.equal(terminalWindowEndMs(END - 1), END - FIVE);
  assert.throws(() => terminalWindowBounds(Number.NaN), /finite/);
}

/* ----------------------------------------------------------------------------------------- */
/* 2. Window values: edges, 5m vs 1h, zero vs unavailable vs incomplete                       */
/* ----------------------------------------------------------------------------------------- */

function testBucketEdges() {
  const buckets = [
    bucket(H1 - FIVE, "9000000000", 99, 99, 0), // 11:00 - before the hour window: out of both
    bucket(H1, "1000000", 1, 1, 0), //              11:05 - first bucket of h1: start is inclusive
    bucket(END - 2 * FIVE, "2000000", 2, 1, 1), //  11:55 - in h1, not in m5
    bucket(M5, "4000000", 4, 3, 1), //              12:00 - the m5 bucket (and the last bucket of h1)
    bucket(END, "8000000000", 88, 88, 0), //        12:05 - still open: end is exclusive, out of both
  ];
  const { windows } = build({ buckets });
  assert.deepEqual([windows.m5.trades, windows.m5.buys, windows.m5.sells, windows.m5.volumeQuote, windows.m5.volumeUsd], [4, 3, 1, "4", "4"]);
  assert.deepEqual([windows.h1.trades, windows.h1.buys, windows.h1.sells, windows.h1.volumeQuote, windows.h1.volumeUsd], [7, 5, 2, "7", "7"]);
  assert.equal(windows.m5.start, iso(M5));
  assert.equal(windows.m5.end, iso(END));
  assert.equal(windows.h1.start, iso(H1));
  assert.equal(windows.h1.end, iso(END));
  assert.equal(windows.m5.coverage, "complete");
  assert.equal(windows.m5.asOf, iso(END));
  // 5m and 1h really are different windows.
  assert.notEqual(windows.m5.volumeQuote, windows.h1.volumeQuote);
  // Duplicate rows for one bucket never double count.
  const dup = build({ buckets: [bucket(M5, "4000000", 4, 3, 1), bucket(M5, "4000000", 4, 3, 1)] }).windows;
  assert.equal(dup.m5.trades, 4);
  assert.equal(dup.m5.volumeQuote, "4");
  // One bucket later both windows have moved forward by exactly one bucket.
  const later = build({ buckets, coverage: { ...FULL, cursorThroughMs: END + 2 * FIVE } }, END + FIVE).windows;
  assert.equal(later.m5.start, iso(END));
  assert.equal(later.m5.trades, 88, "the bucket that was open is now the closed m5 bucket");
  assert.equal(later.h1.start, iso(H1 + FIVE));
  assert.equal(later.h1.trades, 2 + 4 + 88, "11:05 left the window; 12:05 entered it");
}

function testMeasuredZeroUnavailableIncomplete() {
  // Complete coverage and no rows is a measurement: zero, said so, never null.
  const zero = build().windows;
  for (const w of [zero.m5, zero.h1]) {
    assert.equal(w.coverage, "complete");
    assert.deepEqual([w.trades, w.buys, w.sells, w.volumeQuote, w.volumeUsd], [0, 0, 0, "0", "0"]);
    assert.equal(w.priceChangePct, null);
    assert.equal(w.reason, REASON.noTrades);
    assert.equal(w.reason, "no trades in this window");
    assert.equal(w.priceChangeReason, "no trades in this window");
    assert.equal(w.asOf, w.end);
  }
  // Unavailable is never converted to zero, even when rows happen to exist.
  const rows = { buckets: [bucket(M5, "4000000", 4, 3, 1)], candles: [candle(M5, "1", "2")] };
  const cases: Array<[string, TerminalCoverageInput, string]> = [
    ["no cursor row", { metricsSinceMs: H1 - HOUR, cursorSinceMs: null, cursorThroughMs: null }, REASON.noCursor],
    ["cursor not certified", { metricsSinceMs: H1 - HOUR, cursorSinceMs: null, cursorThroughMs: END + 1 }, REASON.streamUncertified],
    ["market never observed", { metricsSinceMs: null, cursorSinceMs: H1 - HOUR, cursorThroughMs: END + 1 }, REASON.marketUnobserved],
    ["certified only after the window", { metricsSinceMs: END, cursorSinceMs: H1 - HOUR, cursorThroughMs: END + HOUR }, REASON.beginsAfter],
  ];
  for (const [label, coverage, reason] of cases) {
    for (const w of Object.values(build({ coverage, ...rows }).windows)) {
      assert.equal(w.coverage, "unavailable", label);
      assert.deepEqual([w.trades, w.buys, w.sells, w.volumeQuote, w.volumeUsd, w.asOf], [null, null, null, null, null, null], label);
      assert.equal(w.reason, reason, label);
      assert.equal(w.start !== null && w.end !== null, true, "start/end are always exposed");
    }
  }
  // The stream is behind the m5 window entirely, but reaches part of the h1 window.
  const behind = build({ coverage: { ...FULL, cursorThroughMs: M5 - 1_000 }, ...rows }).windows;
  assert.equal(behind.m5.coverage, "unavailable");
  assert.equal(behind.m5.reason, REASON.streamBehindWindow);
  assert.equal(behind.h1.coverage, "incomplete");
  assert.equal(behind.h1.asOf, iso(M5 - 1_000));
  assert.equal(behind.h1.reason, REASON.streamBehind);
  assert.equal(behind.h1.trades, null, "an incomplete window withholds counts instead of showing a partial sum");
  assert.equal(behind.h1.volumeQuote, null);
  // Indexer lag inside the m5 window: incomplete, certified up to where the cursor reaches.
  const lag = build({ coverage: { ...FULL, cursorThroughMs: END - 120_000 }, ...rows }).windows.m5;
  assert.equal(lag.coverage, "incomplete");
  assert.equal(lag.asOf, iso(END - 120_000));
  assert.equal(lag.reason, REASON.streamBehind);
  // An OLD market (created long before the hour) whose metrics were first observed inside the hour (late
  // discovery): m5 is complete, h1 is incomplete. Coverage is never backdated to the creation time.
  const young = build({ coverage: { ...FULL, metricsSinceMs: H1 + 20 * 60_000 }, ...rows }).windows;
  assert.equal(young.m5.coverage, "complete");
  assert.equal(young.m5.trades, 4);
  assert.equal(young.h1.coverage, "incomplete");
  assert.equal(young.h1.reason, REASON.beginsInside);
  assert.equal(young.h1.asOf, iso(END));
  assert.equal(young.h1.trades, null);
  // Both causes at once.
  const both = build({ coverage: { ...FULL, metricsSinceMs: H1 + 20 * 60_000, cursorThroughMs: END - 120_000 }, ...rows }).windows.h1;
  assert.equal(both.coverage, "incomplete");
  assert.equal(both.reason, REASON.beginsInsideAndBehind);
  // Edge instants of the certification predicate are inclusive on both sides.
  assert.equal(build({ coverage: { metricsSinceMs: H1, cursorSinceMs: H1, cursorThroughMs: END }, ...rows }).windows.h1.coverage, "complete");
  assert.equal(build({ coverage: { metricsSinceMs: H1 + 1, cursorSinceMs: H1, cursorThroughMs: END }, ...rows }).windows.h1.coverage, "incomplete");
  assert.equal(build({ coverage: { metricsSinceMs: H1, cursorSinceMs: H1 + 1, cursorThroughMs: END }, ...rows }).windows.h1.coverage, "incomplete");
  assert.equal(build({ coverage: { metricsSinceMs: H1, cursorSinceMs: H1, cursorThroughMs: END - 1 }, ...rows }).windows.h1.coverage, "incomplete");
}

/** The existing certification predicate, spelled out once, is what "complete" must equal. */
function testCompleteIsTheExistingPredicate() {
  const sql = metricCoverageSql(new Date(NOW));
  assert.match(sql.text, /m\."metricsSince" <= \$1 AND c\.since <= \$2 AND c\.through >= \$3/);
  const [from, sinceAgain, to] = sql.values as Date[];
  assert.equal(from.getTime(), sinceAgain.getTime());
  assert.equal(to.getTime(), END, "the 24h predicate ends at the same closed-bucket boundary");
  const instants = [null, END - 2 * HOUR, H1 - 1, H1, H1 + 1, M5 - 1, M5, M5 + 1, END - 1, END, END + 1];
  let checked = 0;
  for (const metricsSinceMs of instants) for (const cursorSinceMs of instants) for (const cursorThroughMs of instants) {
    const coverage = { metricsSinceMs, cursorSinceMs, cursorThroughMs };
    for (const [startMs, endMs] of [[M5, END], [H1, END]] as const) {
      const reference = metricsSinceMs !== null && cursorSinceMs !== null && cursorThroughMs !== null
        && metricsSinceMs <= startMs && cursorSinceMs <= startMs && cursorThroughMs >= endMs;
      const result = evaluateWindowCoverage(startMs, endMs, coverage);
      assert.equal(result.coverage === "complete", reference, JSON.stringify({ coverage, startMs }));
      if (result.coverage === "unavailable") assert.equal(result.asOfMs, null);
      else {
        assert.ok(result.asOfMs !== null && result.asOfMs > startMs && result.asOfMs <= endMs);
        assert.equal(result.coverage === "complete", result.reason === null);
      }
      checked += 1;
    }
  }
  assert.equal(checked, instants.length ** 3 * 2);
}

/**
 * A pool cannot have swaps before it exists, so a window is measured from max(start, createdAt).
 * The reference below is written independently of the builder and checked over a grid of instants
 * that straddles every boundary.
 */
function testYoungMarketCoveragePredicate() {
  const instants = [null, H1 - 2 * HOUR, H1 - 1, H1, H1 + 1, M5 - 1, M5, M5 + 1, END - 1, END, END + 1];
  const creations = [null, H1 - 3 * HOUR, H1 - 1, H1, H1 + 1, M5 - 1, M5, M5 + 1, END - 1, END, END + 1];
  let checked = 0;
  for (const createdAtMs of creations) for (const metricsSinceMs of instants) for (const cursorSinceMs of instants) for (const cursorThroughMs of instants) {
    const coverage = { metricsSinceMs, cursorSinceMs, cursorThroughMs };
    for (const [startMs, endMs] of [[M5, END], [H1, END]] as const) {
      const ctx = JSON.stringify({ createdAtMs, coverage, startMs });
      const result = evaluateWindowCoverage(startMs, endMs, coverage, createdAtMs);
      const notCreated = createdAtMs !== null && createdAtMs >= endMs;
      const measuredFrom = createdAtMs !== null && createdAtMs > startMs ? createdAtMs : startMs;
      const observed = metricsSinceMs !== null && cursorSinceMs !== null && cursorThroughMs !== null;
      const reference = !notCreated && observed && metricsSinceMs <= measuredFrom && cursorSinceMs <= measuredFrom && cursorThroughMs >= endMs;
      assert.equal(result.coverage === "complete", reference, ctx);
      assert.equal(result.coveredFromMs, reference ? measuredFrom : null, ctx);
      if (notCreated) {
        assert.equal(result.coverage, "unavailable", ctx);
        assert.equal(result.reason, REASON.marketNotCreated, ctx);
      }
      if (result.coverage === "unavailable") assert.equal(result.asOfMs, null, ctx);
      else {
        assert.ok(result.asOfMs !== null && result.asOfMs > measuredFrom && result.asOfMs <= endMs, ctx);
        assert.equal(result.coverage === "complete", result.reason === null, ctx);
      }
      // Never stricter than the 24h predicate for a market that existed; omitting the creation time is that predicate.
      const strict = evaluateWindowCoverage(startMs, endMs, coverage);
      if (strict.coverage === "complete" && !notCreated) assert.equal(result.coverage, "complete", ctx);
      if (createdAtMs === null) assert.deepEqual(result, strict, ctx);
      checked += 1;
    }
  }
  assert.equal(checked, creations.length * instants.length ** 3 * 2);
}

function testYoungMarketWindows() {
  const born = H1 + 20 * 60_000; // 11:25: inside the hour, before the m5 window
  const rows = {
    buckets: [bucket(END - 2 * FIVE, "1000000", 1, 1, 0), bucket(M5, "2000000", 2, 1, 1)],
    candles: [candle(END - 2 * FIVE, "2.0", "2.5"), candle(M5, "2.5", "3.0")],
  };
  // The live stream saw the pool being created: h1 is complete and is the market's whole life so far.
  const observed = build({ createdAtMs: born, coverage: { ...FULL, metricsSinceMs: born }, ...rows }).windows;
  assert.equal(observed.h1.coverage, "complete");
  assert.deepEqual([observed.h1.trades, observed.h1.buys, observed.h1.sells, observed.h1.volumeQuote, observed.h1.volumeUsd], [3, 2, 1, "3", "3"]);
  assert.equal(observed.h1.start, iso(H1), "start stays the window start; coveredFrom says where measuring began");
  assert.equal(observed.h1.coveredFrom, iso(born));
  assert.equal(observed.h1.asOf, iso(END));
  assert.equal(observed.h1.reason, null);
  assert.equal(observed.m5.coveredFrom, iso(M5), "the m5 window starts after birth: measured from its own start");
  // Birth exactly at the window start is the strict case; one millisecond later is a young market.
  assert.equal(build({ createdAtMs: H1, coverage: { ...FULL, metricsSinceMs: H1 }, ...rows }).windows.h1.coveredFrom, iso(H1));
  const bornInM5 = build({ createdAtMs: M5 + 90_000, coverage: { ...FULL, metricsSinceMs: M5 + 90_000 }, buckets: [bucket(M5, "500000", 1, 1, 0)], candles: [candle(M5, "1", "1.1")] }).windows;
  assert.deepEqual([bornInM5.m5.coverage, bornInM5.m5.coveredFrom, bornInM5.m5.trades, bornInM5.h1.coverage, bornInM5.h1.trades], ["complete", iso(M5 + 90_000), 1, "complete", 1]);
  // A pool with no trades yet that was observed from birth: a measured zero, not a gap.
  const quiet = build({ createdAtMs: born, coverage: { ...FULL, metricsSinceMs: born }, buckets: [], candles: [] }).windows.h1;
  assert.deepEqual([quiet.coverage, quiet.trades, quiet.volumeUsd, quiet.reason], ["complete", 0, "0", REASON.noTrades]);
  // A market that did not exist yet has nothing to measure, whatever the stream says.
  for (const coverage of [{ ...FULL, metricsSinceMs: END }, NO_COVERAGE, FULL]) {
    for (const createdAtMs of [END, END + 1, NOW]) {
      for (const w of Object.values(build({ createdAtMs, coverage, buckets: [], candles: [] }).windows)) {
        assert.equal(w.coverage, "unavailable");
        assert.equal(w.reason, REASON.marketNotCreated);
        assert.deepEqual([w.trades, w.buys, w.sells, w.volumeQuote, w.volumeUsd, w.asOf, w.coveredFrom], [null, null, null, null, null, null, null]);
      }
    }
  }
  assert.equal(build({ createdAtMs: END - 1, coverage: { metricsSinceMs: END - 1, cursorSinceMs: H1, cursorThroughMs: END }, buckets: [], candles: [] }).windows.m5.coverage, "complete", "created 1 ms before the end is inside the window");
  // Late discovery: the stream first saw the pool AFTER it was created. Coverage is never backdated.
  const late = build({ createdAtMs: born, coverage: { ...FULL, metricsSinceMs: born + 1 }, ...rows }).windows.h1;
  assert.deepEqual([late.coverage, late.reason, late.trades, late.coveredFrom], ["incomplete", REASON.beginsInside, null, null]);
  // The certified stream only began after the pool was created (an indexer gap in between).
  const gap = build({ createdAtMs: born, coverage: { metricsSinceMs: born, cursorSinceMs: born + 60_000, cursorThroughMs: END + 1 }, ...rows }).windows.h1;
  assert.deepEqual([gap.coverage, gap.reason, gap.trades], ["incomplete", REASON.beginsInside, null]);
  // A young market whose stream has not reached the end of the window yet: incomplete up to the cursor.
  const behind = build({ createdAtMs: born, coverage: { ...FULL, metricsSinceMs: born, cursorThroughMs: END - 120_000 }, ...rows }).windows.h1;
  assert.deepEqual([behind.coverage, behind.reason, behind.asOf, behind.trades], ["incomplete", REASON.streamBehind, iso(END - 120_000), null]);
  // A young market whose stream is behind the moment it was born: not there yet.
  const notReached = build({ createdAtMs: born, coverage: { ...FULL, metricsSinceMs: born, cursorThroughMs: born - 1 }, ...rows }).windows.h1;
  assert.deepEqual([notReached.coverage, notReached.reason], ["unavailable", REASON.streamBehindWindow]);
  // An unknown creation time is strict: never a guess in the market's favour.
  const unknown = build({ createdAtMs: null, coverage: { ...FULL, metricsSinceMs: born }, ...rows }).windows.h1;
  assert.deepEqual([unknown.coverage, unknown.reason, unknown.trades, unknown.coveredFrom], ["incomplete", REASON.beginsInside, null, null]);
  // A creation time that is not a finite instant is treated as unknown (strict), never trusted.
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(evaluateWindowCoverage(M5, END, FULL, bad), evaluateWindowCoverage(M5, END, FULL), String(bad));
    assert.equal(evaluateWindowCoverage(M5, END, { ...FULL, metricsSinceMs: M5 + 1 }, bad).coverage, "incomplete", String(bad));
  }
  // An old market is measured over the whole window: coveredFrom is the window start (the 24h predicate).
  const old = build({ ...rows }).windows;
  assert.deepEqual([old.m5.coveredFrom, old.h1.coveredFrom], [iso(M5), iso(H1)]);
  // Only complete windows carry a coveredFrom; withheld ones never do.
  for (const w of [late, gap, behind, notReached, unknown, ...Object.values(build({ coverage: NO_COVERAGE }).windows)]) assert.equal(w.coveredFrom ?? null, null);
  // The failure fallback never claims a measured period.
  for (const w of Object.values(unavailableDiscoveryTerminalWindows(NOW, REASON.readFailed).windows)) assert.equal(w.coveredFrom, null);
}

/* ----------------------------------------------------------------------------------------- */
/* 3. Price change                                                                            */
/* ----------------------------------------------------------------------------------------- */

function testPriceChange() {
  const traded = [bucket(M5, "1000000", 1, 1, 0), bucket(END - 2 * FIVE, "1000000", 1, 1, 0)];
  const history = [
    candle(H1 - FIVE, "0.90", "1.00"), //        11:00 latest candle before the hour window: the h1 reference
    candle(H1 + 25 * 60_000, "1.00", "1.10"), // 11:30
    candle(END - 2 * FIVE, "1.10", "1.20"), //   11:55 the m5 reference
    candle(M5, "1.20", "1.50"), //               12:00 the only m5 candle
    candle(END, "1.50", "9.00"), //              12:05 still open: must never be read
  ];
  const w = build({ buckets: traded, candles: history }).windows;
  assert.equal(w.h1.priceChangePct, "50", "close of 11:00 (1.00) -> close of 12:00 (1.50)");
  assert.equal(w.h1.priceBasis, "previous-close");
  assert.equal(w.m5.priceChangePct, "25", "close of 11:55 (1.20) -> close of 12:00 (1.50), not an hour-aligned candle");
  assert.equal(w.m5.priceBasis, "previous-close");
  assert.equal(w.m5.priceChangeReason, null);
  assert.equal(w.h1.reason, null, "every field populated: no reason");
  // Rounding, sign, no change, tiny 30-decimal prices.
  const one = (before: string, after: string) => build({ buckets: traded, candles: [candle(M5 - FIVE, before, before), candle(M5, after, after)] }).windows.m5;
  assert.equal(one("1.20", "1.25").priceChangePct, "4.1667");
  assert.equal(one("2", "1.5").priceChangePct, "-25");
  assert.equal(one("3", "3").priceChangePct, "0");
  assert.equal(one("0.000001000000000000000000000000", "0.000001500000000000000000000000").priceChangePct, "50");
  // The reference candle may be any age: a quiet market keeps its last price.
  const old = build({ buckets: traded, candles: [candle(H1 - 30 * HOUR, "1", "1"), candle(M5, "2", "2")] }).windows;
  assert.equal(old.m5.priceChangePct, "100");
  assert.equal(old.m5.priceBasis, "previous-close");
  // Duplicate candle rows do not shift the reference.
  const dup = build({ buckets: traded, candles: [candle(M5 - FIVE, "1", "1"), candle(M5 - FIVE, "5", "5"), candle(M5, "2", "2")] }).windows.m5;
  assert.equal(dup.priceChangePct, "100");
  // Unusable prices.
  assert.equal(one("0", "1").priceChangePct, null);
  assert.equal(one("0", "1").priceChangeReason, REASON.badPrice);
  assert.equal(one("abc", "1").priceChangeReason, REASON.badPrice);
  // Price change does not depend on volume coverage.
  const incompleteVolume = build({ coverage: { ...FULL, metricsSinceMs: H1 + 20 * 60_000 }, buckets: traded, candles: history }).windows.h1;
  assert.equal(incompleteVolume.coverage, "incomplete");
  assert.equal(incompleteVolume.priceChangePct, "50");
  assert.equal(incompleteVolume.priceChangeReason, null);
  assert.equal(incompleteVolume.reason, REASON.beginsInside);
}

function testReferencePriceRules() {
  const traded = [bucket(M5, "1000000", 1, 1, 0), bucket(END - 2 * FIVE, "1000000", 1, 1, 0)];
  // New market: created inside the hour, no earlier candle -> open of the first in-window candle.
  const created = H1 + 10 * 60_000;
  const fresh = build({
    createdAtMs: created,
    coverage: { ...FULL, metricsSinceMs: created },
    buckets: traded,
    candles: [candle(END - 2 * FIVE, "2.0", "2.5"), candle(M5, "2.5", "3.0")],
  }).windows;
  assert.equal(fresh.h1.priceChangePct, "50", "first-open 2.0 -> last close 3.0");
  assert.equal(fresh.h1.priceBasis, "first-open");
  assert.equal(fresh.m5.priceChangePct, "20", "m5 still has a previous candle (11:55 close 2.5)");
  assert.equal(fresh.m5.priceBasis, "previous-close");
  // The same market when its only trade is in the m5 window: nothing existed before it, so first-open.
  const lone = build({ createdAtMs: created, buckets: [bucket(M5, "1000000", 1, 1, 0)], candles: [candle(M5, "2.5", "3.0")] }).windows;
  assert.equal(lone.m5.priceChangePct, "20");
  assert.equal(lone.m5.priceBasis, "first-open");
  // An older market with no earlier candle in retained history: null, with a reason (never invented).
  const aged = build({ createdAtMs: H1 - 1, buckets: traded, candles: [candle(M5, "2.5", "3.0")] }).windows;
  for (const w of [aged.m5, aged.h1]) {
    assert.equal(w.priceChangePct, null);
    assert.equal(w.priceBasis, null);
    assert.equal(w.priceChangeReason, REASON.noReference);
    assert.equal(w.reason, REASON.noReference);
  }
  assert.equal(aged.m5.trades, 1, "volume is unaffected by a missing price reference");
  // Created exactly at the start of the examined history still counts as younger than it.
  assert.equal(build({ createdAtMs: H1, buckets: traded, candles: [candle(M5, "2.5", "3.0")] }).windows.h1.priceBasis, "first-open");
  // Unknown creation time never qualifies for the first-open rule.
  assert.equal(build({ createdAtMs: null, buckets: traded, candles: [candle(M5, "2.5", "3.0")] }).windows.h1.priceChangeReason, REASON.noReference);
  // No candle in the window.
  assert.equal(build({ buckets: [], candles: [] }).windows.m5.priceChangeReason, REASON.noTrades, "certified no trades wins");
  assert.equal(build({ buckets: traded, candles: [] }).windows.m5.priceChangeReason, REASON.candlesMissing, "certified trades but no candle rows");
  assert.equal(build({ coverage: NO_COVERAGE, candles: [] }).windows.m5.priceChangeReason, REASON.noCandles);
  assert.equal(build({ createdAtMs: END + 1, candles: [], coverage: NO_COVERAGE }).windows.m5.priceChangeReason, REASON.marketNotCreated);
  // Candles inside a window certified as having no trades contradict it.
  const conflict = build({ buckets: [], candles: [candle(M5 - FIVE, "1", "1"), candle(M5, "1", "2")] }).windows.m5;
  assert.equal(conflict.priceChangeReason, REASON.candleConflict);
  assert.equal(conflict.priceChangePct, null);
}

/* ----------------------------------------------------------------------------------------- */
/* 4. USD, decimals, invariants                                                               */
/* ----------------------------------------------------------------------------------------- */

function testUsdAndDecimals() {
  const eth = build({ quote: { decimals: 18, isUsdStable: false }, buckets: [bucket(M5, (10n ** 18n).toString(), 1, 1, 0)] }).windows.m5;
  assert.equal(eth.volumeQuote, "1");
  assert.equal(eth.volumeUsd, null, "no ETH/USD conversion: USD volume only for a USD-stable quote");
  assert.equal(eth.volumeUsdReason, REASON.usdNotStable);
  assert.equal(eth.trades, 1);
  assert.equal(eth.coverage, "complete");
  const usd = build({ buckets: [bucket(M5, "1500000", 1, 1, 0)] }).windows.m5;
  assert.equal(usd.volumeUsd, "1.5");
  assert.equal(usd.volumeUsdReason, null);
  // Unknown or out-of-range decimals: counts stay, volume is null with a reason, never a guess.
  for (const decimals of [null, 37, -1, 1.5, Number.NaN]) {
    const w = build({ quote: { decimals, isUsdStable: true }, buckets: [bucket(M5, "1500000", 2, 2, 0)] }).windows.m5;
    assert.equal(w.trades, 2, String(decimals));
    assert.equal(w.volumeQuote, null, String(decimals));
    assert.equal(w.volumeUsd, null, String(decimals));
    assert.equal(w.reason, REASON.quoteDecimalsUnknown, String(decimals));
    assert.equal(w.volumeUsdReason, REASON.quoteDecimalsUnknown, String(decimals));
  }
  // Formatting is exact (no JS number), canonical, and handles the whole decimals range.
  const fmt = (raw: string, decimals: number) => build({ quote: { decimals, isUsdStable: true }, buckets: [bucket(M5, raw)] }).windows.m5.volumeQuote;
  assert.equal(fmt("1500", 0), "1500");
  assert.equal(fmt("1", 18), `0.${"0".repeat(17)}1`);
  assert.equal(fmt("123456789012345678901234567890", 18), "123456789012.34567890123456789");
  assert.equal(fmt("10", 36), `0.${"0".repeat(34)}1`);
  assert.equal(fmt("0", 6), "0");
  assert.equal(fmt("1000000", 6), "1");
  // Incomplete or unavailable USD volume carries the coverage reason.
  assert.equal(build({ coverage: NO_COVERAGE }).windows.m5.volumeUsdReason, REASON.noCursor);
}

function testReasonInvariants() {
  const instants = [null, END - 2 * HOUR, H1, H1 + 1, M5, END - 1, END, END + 1];
  const bucketSets: TerminalBucketRow[][] = [[], [bucket(M5, "1500000", 2, 1, 1)], [bucket(H1, "7", 3, 2, 1), bucket(M5, "1500000", 2, 1, 1)]];
  const candleSets: TerminalCandleRow[][] = [[], [candle(M5, "1", "2")], [candle(H1 - FIVE, "1", "1"), candle(M5, "1", "2")]];
  const quotes: Array<TerminalWindowInput["quote"]> = [{ decimals: 6, isUsdStable: true }, { decimals: 18, isUsdStable: false }, { decimals: null, isUsdStable: true }];
  const creations = [H1 - 5 * HOUR, M5 - 1, END + 1, null];
  let n = 0;
  for (const metricsSinceMs of instants) for (const cursorSinceMs of instants) for (const cursorThroughMs of instants)
    for (const buckets of bucketSets) for (const candles of candleSets) for (const quote of quotes) for (const createdAtMs of creations) {
      const result = build({ coverage: { metricsSinceMs, cursorSinceMs, cursorThroughMs }, buckets, candles, quote, createdAtMs });
      for (const w of [result.windows.m5, result.windows.h1]) {
        n += 1;
        const ctx = JSON.stringify({ metricsSinceMs, cursorSinceMs, cursorThroughMs, buckets: buckets.length, candles: candles.length, quote, createdAtMs, window: w.start });
        const fields = [w.priceChangePct, w.volumeQuote, w.volumeUsd, w.trades, w.buys, w.sells];
        // The one rule for consumers: no reason <=> complete coverage and every field populated.
        assert.equal(w.reason === null, w.coverage === "complete" && fields.every((f) => f !== null), ctx);
        if (w.coverage !== "complete") assert.deepEqual([w.trades, w.buys, w.sells, w.volumeQuote, w.volumeUsd], [null, null, null, null, null], ctx);
        if (w.coverage === "unavailable") assert.equal(w.asOf, null, ctx);
        if (w.coverage === "complete") assert.equal(w.asOf, w.end, ctx);
        if (w.coverage === "incomplete") assert.ok(w.asOf !== null && w.asOf > w.start! && w.asOf <= w.end!, ctx);
        assert.equal(w.priceChangePct === null, w.priceChangeReason !== null, ctx);
        assert.equal(w.priceChangePct === null, w.priceBasis === null, ctx);
        assert.equal(w.volumeUsd === null, w.volumeUsdReason !== null, ctx);
        if (w.trades !== null) assert.ok(w.trades >= (w.buys ?? 0) + (w.sells ?? 0), ctx);
        assert.equal(Date.parse(w.end!) - Date.parse(w.start!), w === result.windows.m5 ? FIVE : HOUR, ctx);
        assert.equal(Date.parse(w.end!) % FIVE, 0, ctx);
        // A zero is only ever a certified measurement.
        if (w.trades === 0) assert.equal(w.coverage, "complete", ctx);
      }
    }
  assert.ok(n > 100_000, `matrix ran ${n} windows`);
}

function testFreshnessAndAvailability() {
  const reach = (cursorThroughMs: number | null) => buildDiscoveryFreshness({ lastSwapAtMs: M5 + 5_000, cursorThroughMs }, NOW);
  assert.deepEqual(reach(END + 90_000), { lastSwapAt: iso(M5 + 5_000), metricsAsOf: iso(END), generatedAt: iso(NOW) }, "capped at the window end");
  assert.equal(reach(END - 120_000).metricsAsOf, iso(END - 120_000), "behind the window end: the lag is visible");
  assert.equal(reach(null).metricsAsOf, null);
  assert.equal(buildDiscoveryFreshness({ lastSwapAtMs: null, cursorThroughMs: END }, NOW).lastSwapAt, null);
  assert.deepEqual(build().freshness, { lastSwapAt: iso(M5 + 60_000), metricsAsOf: iso(END), generatedAt: iso(NOW) });
  assert.equal(windowAvailability("complete"), "available");
  assert.equal(windowAvailability("incomplete"), "partial");
  assert.equal(windowAvailability("unavailable"), "unavailable");
  // Failure fallback: unavailable with a reason, never zeros.
  const failed = unavailableDiscoveryTerminalWindows(NOW, REASON.readFailed, M5);
  for (const w of Object.values(failed.windows)) {
    assert.equal(w.coverage, "unavailable");
    assert.deepEqual([w.trades, w.buys, w.sells, w.volumeQuote, w.volumeUsd, w.priceChangePct, w.asOf], [null, null, null, null, null, null, null]);
    assert.equal(w.reason, REASON.readFailed);
  }
  assert.equal(failed.windows.m5.start, iso(M5));
  assert.deepEqual(failed.freshness, { lastSwapAt: iso(M5), metricsAsOf: null, generatedAt: iso(NOW) });
}

function testUnreadableBuckets() {
  for (const bad of [bucket(M5, "12.5"), bucket(M5, "abc"), bucket(M5, "", 1, 1, 0), bucket(M5, "100", -1, 0, 0), bucket(M5, "100", Number.NaN, 0, 0), bucket(M5, "100", 1.5, 0, 0)]) {
    const w = build({ buckets: [bad] }).windows.m5;
    assert.equal(w.coverage, "unavailable", JSON.stringify(bad));
    assert.equal(w.reason, REASON.invalidRows);
    assert.equal(w.trades, null, "unreadable data is never reported as a number");
    assert.deepEqual([w.asOf, w.coveredFrom], [null, null], "a window downgraded by unreadable rows claims no measured period");
  }
  // Unreadable rows outside the window do not matter.
  assert.equal(build({ buckets: [bucket(H1 - FIVE, "garbage"), bucket(M5, "1000000")] }).windows.m5.coverage, "complete");
}

/* ----------------------------------------------------------------------------------------- */
/* 5. SQL text, parameters, shared reader                                                     */
/* ----------------------------------------------------------------------------------------- */

const isDate = (value: unknown): value is Date => Object.prototype.toString.call(value) === "[object Date]";

function testSqlTextAndParameters() {
  const ids = ["4663:uniswap-v2:0xaaa", "4663:uniswap-v4:0xbbb", "4663:uniswap-v2:0xccc"];
  const sql = terminalWindowsQuery(ids, NOW);
  assert.ok(sql.text.includes(TERMINAL_WINDOWS_QUERY_TAG), "tag keeps the statement recognisable in logs");
  assert.match(sql.text, /^\/\* layer1:terminal-windows \*\/\s*SELECT\b/);
  // Read-only.
  assert.doesNotMatch(sql.text, /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|vacuum|lock)\b/i);
  // Every table the contract names, and 5m candles only (never the hour-aligned 1h rows).
  for (const table of ["DiscoveredMarket", "DiscoveryMetricBucket", "DiscoveryMetricCursor", "DiscoveredCandle"]) assert.ok(sql.text.includes(`"${table}"`), table);
  assert.ok(sql.text.includes(`"interval" = '5m'`));
  assert.ok(!sql.text.includes("'1h'") && !sql.text.includes("'1d'"));
  // Same cursor join as the 24h metrics.
  assert.match(sql.text, /c\.id = \(m\."chainId"::text \|\| ':' \|\| m\."venueId"\)/);
  // The id filter is the outer statement's only WHERE: an IN list, one placeholder per id, after the five instants.
  assert.match(sql.text, /\n\s*WHERE m\.id IN \(\$6,\$7,\$8\)\s*$/);
  assert.doesNotMatch(sql.text, /\bNOT\s+IN\b/i);
  // Half-open window on bucket open time; the reference candle is the single latest one before the start.
  assert.match(sql.text, /b\."openTime" >= \$\d+ AND b\."openTime" < \$\d+/);
  assert.match(sql.text, /x\."openTime" >= \$\d+ AND x\."openTime" < \$\d+/);
  assert.match(sql.text, /y\."openTime" < \$\d+\s+ORDER BY y\."openTime" DESC LIMIT 1/);
  // Large numerics leave SQL as text; times leave as epoch milliseconds.
  assert.match(sql.text, /b\."quoteAmount"::text/);
  assert.match(sql.text, /\(extract\(epoch FROM m\."metricsSince"\) \* 1000\)::float8 AS "metricsSinceMs"/);
  assert.match(sql.text, /\(extract\(epoch FROM c\.through\) \* 1000\)::float8 AS "cursorThroughMs"/);
  // Fully parameterised: ids and instants are bound values, never spliced into the text.
  for (const id of ids) {
    assert.ok(!sql.text.includes(id), id);
    assert.ok(sql.values.includes(id), id);
  }
  const dates = sql.values.filter(isDate);
  assert.deepEqual(dates.map((d) => d.getTime()), [H1, END, H1, END, H1], "start/end of the h1 window, in statement order");
  assert.equal(new Set(sql.text.match(/\$\d+/g)).size, sql.values.length, "one placeholder per bound value");
  assert.equal(sql.values.length, ids.length + 5);
  // The window end is the 24h metrics' closed-bucket boundary.
  assert.equal(dates[1].getTime(), metricWindow(new Date(NOW)).end.getTime());
  // One statement whatever the page size: only the id list grows.
  const wide = terminalWindowsQuery(Array.from({ length: 50 }, (_, i) => `4663:uniswap-v2:0x${i}`), NOW);
  const shape = (text: string) => text.replace(/IN \([^)]*\)/, "IN (...)").replace(/\$\d+/g, "$");
  assert.equal(shape(wide.text), shape(sql.text));
  assert.equal(wide.values.length, 55);
}

async function testSharedReader() {
  const usdgId = `4663:${USDG_ADDRESS.toLowerCase()}`;
  const market = (id: string, lastSwapAt: Date | null = null) => ({ id, quoteAssetId: usdgId, createdAt: new Date(H1 - HOUR), lastSwapAt });
  const assets = new Map([[usdgId, { decimals: 6, normalizedAddress: USDG_ADDRESS.toLowerCase() }]]);
  const markets = Array.from({ length: 50 }, (_, i) => market(`4663:uniswap-v2:0x${i}`));
  const row = (id: string): TerminalWindowsRow => ({ id, metricsSinceMs: H1 - HOUR, cursorSinceMs: H1 - HOUR, cursorThroughMs: END + 1_000, buckets: [[M5, "1500000", 2, 1, 1]], candles: [[M5 - FIVE, "1", "1"], [M5, "1", "2"]] });
  let calls = 0;
  const statements: Array<{ values: unknown[] }> = [];
  const map = await readTerminalWindows(async (statement) => {
    calls += 1;
    statements.push(statement);
    return markets.map((m) => row(m.id));
  }, [...markets, markets[0]], assets, NOW);
  assert.equal(calls, 1, "one grouped statement for the whole page, never one per market");
  assert.deepEqual(stringIds(statements[0].values), markets.map((m) => m.id), "each id once (a market listed twice is read once), in page order");
  assert.equal(map.size, 50);
  assert.equal(map.get(markets[7].id)!.windows.m5.volumeUsd, "1.5");
  assert.equal(map.get(markets[7].id)!.windows.m5.priceChangePct, "100");
  assert.equal((await readTerminalWindows(async () => { calls += 1; return []; }, [], assets, NOW)).size, 0);
  assert.equal(calls, 1, "no markets, no statement");
  // A market the statement did not return is unavailable, never zero.
  const missing = await readTerminalWindows(async () => [row(markets[0].id)], markets.slice(0, 2), assets, NOW);
  assert.equal(missing.get(markets[1].id)!.windows.h1.coverage, "unavailable");
  assert.equal(missing.get(markets[1].id)!.windows.h1.trades, null);
  // A failing read degrades the windows, logs without detail, and does not throw.
  const errors: unknown[][] = [];
  const realError = console.error;
  const degraded = await (async () => {
    console.error = (...args: unknown[]) => { errors.push(args); };
    try {
      return await readTerminalWindows(async () => { throw new Error("canceling statement due to statement timeout: secret-detail"); }, markets.slice(0, 3), assets, NOW);
    } finally { console.error = realError; }
  })();
  assert.equal(degraded.size, 3);
  for (const view of degraded.values()) {
    assert.equal(view.windows.m5.coverage, "unavailable");
    assert.equal(view.windows.h1.reason, REASON.readFailed);
    assert.equal(view.windows.m5.trades, null);
  }
  assert.equal(errors.length, 1);
  assert.doesNotMatch(JSON.stringify(errors), /secret-detail|timeout/);
  // Driver neutrality: numbers as strings and jsonb as text map to the identical result.
  const natural = terminalWindowsForMarkets([row(markets[0].id)], [markets[0]], assets, NOW).get(markets[0].id);
  const textual = terminalWindowsForMarkets([{
    id: markets[0].id,
    metricsSinceMs: String(H1 - HOUR),
    cursorSinceMs: String(H1 - HOUR),
    cursorThroughMs: String(END + 1_000),
    buckets: JSON.stringify([[M5, "1500000", 2, 1, 1]]),
    candles: JSON.stringify([[M5 - FIVE, "1", "1"], [M5, "1", "2"]]),
  }], [markets[0]], assets, NOW).get(markets[0].id);
  assert.deepEqual(textual, natural);
  // Unreadable cells are unavailable, not partial.
  const garbage = terminalWindowsForMarkets([{ ...row(markets[0].id), buckets: "not json" }], [markets[0]], assets, NOW).get(markets[0].id)!;
  assert.equal(garbage.windows.m5.coverage, "unavailable");
  assert.equal(garbage.windows.m5.reason, REASON.invalidRows);
  // Decimals and the USD flag come from the asset map: a WETH quote is not a USD stable.
  const weth = { ...market("4663:uniswap-v2:0xeth"), quoteAssetId: `4663:${WETH_ADDRESS.toLowerCase()}` };
  const wethAssets = new Map([[weth.quoteAssetId, { decimals: 18, normalizedAddress: WETH_ADDRESS.toLowerCase() }]]);
  const w = terminalWindowsForMarkets([{ ...row(weth.id), buckets: [[M5, (2n * 10n ** 18n).toString(), 1, 1, 0]] }], [weth], wethAssets, NOW).get(weth.id)!;
  assert.equal(w.windows.m5.volumeQuote, "2");
  assert.equal(w.windows.m5.volumeUsd, null);
  // An asset the page did not load: decimals unknown, not USD.
  const noAsset = terminalWindowsForMarkets([row(markets[0].id)], [markets[0]], new Map(), NOW).get(markets[0].id)!;
  assert.equal(noAsset.windows.m5.volumeQuote, null);
  assert.equal(noAsset.windows.m5.trades, 2);
}

/* ----------------------------------------------------------------------------------------- */
/* 6. Fixture shared by the view, search and read-path tests                                  */
/* ----------------------------------------------------------------------------------------- */

const CHAIN = 4663;
const lowerOf = (a: string) => a.toLowerCase();
const TOKENS = {
  A: getAddress("0x1111111111111111111111111111111111111111"),
  B: getAddress("0x2222222222222222222222222222222222222222"),
  C: getAddress("0x3333333333333333333333333333333333333333"),
  D: getAddress("0x4444444444444444444444444444444444444444"),
};
const PAIRS = {
  p1: getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  p2: getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),
  p3: getAddress("0xcccccccccccccccccccccccccccccccccccccccc"),
  p4: getAddress("0xdddddddddddddddddddddddddddddddddddddddd"),
};
const V4_POOL_ID = `0x${"ab12".repeat(16)}`;

const asset = (address: string, symbol: string, decimals: number | null): DiscoveryAssetRecord => ({
  id: `${CHAIN}:${lowerOf(address)}`,
  chainId: CHAIN,
  address: getAddress(address),
  normalizedAddress: lowerOf(address),
  name: symbol,
  symbol,
  decimals,
  totalSupply: null,
  firstSeenBlock: 1n,
  firstSeenAt: new Date(NOW - 10 * DAY),
  source: "fixture",
  metadataStatus: "RESOLVED",
  metadataError: null,
});
const ASSETS = [asset(TOKENS.A, "AAA", 18), asset(TOKENS.B, "BBB", 18), asset(TOKENS.C, "CCC", 18), asset(TOKENS.D, "DDD", 18), asset(USDG_ADDRESS, "USDG", 6), asset(WETH_ADDRESS, "WETH", 18)];
const VENUES: DiscoveryVenueRecord[] = [
  { id: `${CHAIN}:uniswap-v2`, venueId: "uniswap-v2", name: "Uniswap V2", protocol: "UNISWAP_V2", chainId: CHAIN, factory: TOKENS.A, version: "2", enabled: true },
  { id: `${CHAIN}:uniswap-v4`, venueId: "uniswap-v4", name: "Uniswap V4", protocol: "UNISWAP_V4", chainId: CHAIN, factory: TOKENS.B, version: "4", enabled: true },
];
const assetMapOf = () => new Map(ASSETS.map((a) => [a.id, a]));
const venueMapOf = () => new Map(VENUES.map((v) => [v.id, v]));

/** A V2 market when `pair` is given (poolId = lowercase pair, poolAddress = checksummed), else a V4 pool. */
function market(n: number, over: Partial<DiscoveryMarketRecord> & { base: string; quote: string; pair?: string }): DiscoveryMarketRecord {
  const { base, quote, pair, ...rest } = over;
  const poolId = pair ? lowerOf(pair) : V4_POOL_ID;
  const venueId = pair ? "uniswap-v2" : "uniswap-v4";
  return {
    id: `${CHAIN}:${venueId}:${poolId}`,
    chainId: CHAIN,
    marketKey: `${CHAIN}:${venueId}:${poolId}`,
    venueRowId: `${CHAIN}:${venueId}`,
    venueId,
    poolId,
    poolAddress: pair ?? null,
    baseAssetId: `${CHAIN}:${lowerOf(base)}`,
    quoteAssetId: `${CHAIN}:${lowerOf(quote)}`,
    currency0: base,
    currency1: quote,
    feeTier: 3000,
    hooks: null,
    tickSpacing: null,
    createdBlock: BigInt(1000 + n),
    createdAt: new Date(NOW - (30 - n) * DAY),
    discoveredAt: new Date(NOW - (30 - n) * DAY + 1_000),
    status: "ACTIVE",
    classification: pair ? "OTHER_SUPPORTED_DEX" : "UNISWAP_V4",
    sqrtPriceX96: null,
    tick: null,
    liquidity: null,
    priceQuote: "1.5",
    priceUsd: "1.5",
    liquidityUsd: "1000",
    tradeCount: 10,
    buyCount: 6,
    sellCount: 4,
    lastSwapAt: new Date(M5 + 60_000),
    lastSwapBlock: 5000n,
    createdTxHash: "0x01",
    createdLogIndex: 0,
    ...rest,
  };
}

/** Per-market rows the grouped statement would return; the same canned rows feed both read paths. */
type Canned = { coverage: TerminalCoverageInput; buckets: TerminalBucketRow[]; candles: TerminalCandleRow[] };
const FULL_COVERAGE: TerminalCoverageInput = { metricsSinceMs: NOW - 2 * DAY, cursorSinceMs: NOW - 2 * DAY, cursorThroughMs: END + 90_000 };
const FIXTURE: Array<{ record: DiscoveryMarketRecord; canned: Canned }> = [
  // young: newest. Created and first observed 11:50, inside the hour: m5 and h1 complete (h1 is measured from
  // birth: its volume is the market's whole life so far), first-open reference.
  {
    record: market(5, { base: TOKENS.D, quote: USDG_ADDRESS, pair: PAIRS.p4, createdAt: new Date(H1 + 45 * 60_000) }),
    canned: {
      coverage: { ...FULL_COVERAGE, metricsSinceMs: H1 + 45 * 60_000 },
      buckets: [bucket(END - 2 * FIVE, "1000000", 1, 1, 0), bucket(M5, "2000000", 2, 1, 1)],
      candles: [candle(END - 2 * FIVE, "2.0", "2.5"), candle(M5, "2.5", "3.0")],
    },
  },
  // usd: USDG quote, complete coverage, long history. The window edges are exercised here.
  {
    record: market(4, { base: TOKENS.A, quote: USDG_ADDRESS, pair: PAIRS.p1 }),
    canned: {
      coverage: FULL_COVERAGE,
      buckets: [bucket(H1 + 25 * 60_000, "3000000", 2, 1, 1), bucket(END - 2 * FIVE, "1500000", 1, 1, 0), bucket(M5, "2500000", 3, 2, 1)],
      candles: [candle(H1 - FIVE, "0.9", "1.0"), candle(H1 + 25 * 60_000, "1.0", "1.1"), candle(END - 2 * FIVE, "1.1", "1.2"), candle(M5, "1.2", "1.5")],
    },
  },
  // eth: WETH quote (no USD volume); an old market whose earlier candles are outside retained history.
  {
    record: market(3, { base: TOKENS.B, quote: WETH_ADDRESS, pair: PAIRS.p2 }),
    canned: { coverage: FULL_COVERAGE, buckets: [bucket(M5, (10n ** 18n).toString(), 1, 0, 1)], candles: [candle(M5, "0.5", "0.6")] },
  },
  // unobserved: never seen by the live metrics stream: windows unavailable, but candles still give a price.
  {
    record: market(2, { base: TOKENS.C, quote: USDG_ADDRESS, pair: PAIRS.p3, lastSwapAt: null }),
    canned: { coverage: { ...FULL_COVERAGE, metricsSinceMs: null }, buckets: [], candles: [candle(H1 - FIVE, "4", "4"), candle(M5, "4", "5")] },
  },
  // v4: the V4 pool of the same A/USDG pair as `usd` (a "related market"); complete, no trades in the windows.
  {
    record: market(1, { base: TOKENS.A, quote: USDG_ADDRESS }),
    canned: { coverage: FULL_COVERAGE, buckets: [], candles: [] },
  },
];
const [YOUNG, USD, ETH, UNOBSERVED, V4] = FIXTURE;
const V2_USD = USD.record; // A/USDG on V2: poolAddress is checksummed, poolId lowercase
const V4_POOL = V4.record; // same pair on V4: 64-hex PoolId, poolAddress null

function cannedRow(id: string, encoding: "natural" | "text"): TerminalWindowsRow {
  const entry = FIXTURE.find((f) => f.record.id === id)!;
  const buckets = entry.canned.buckets.map((b) => [b.openTimeMs, b.quoteAmount, b.trades, b.buys, b.sells]);
  const candles = entry.canned.candles.map((c) => [c.openTimeMs, c.open, c.close]);
  const c = entry.canned.coverage;
  const text = (v: number | null) => (v === null ? null : String(v));
  return encoding === "natural"
    ? { id, metricsSinceMs: c.metricsSinceMs, cursorSinceMs: c.cursorSinceMs, cursorThroughMs: c.cursorThroughMs, buckets, candles }
    : { id, metricsSinceMs: text(c.metricsSinceMs), cursorSinceMs: text(c.cursorSinceMs), cursorThroughMs: text(c.cursorThroughMs), buckets: JSON.stringify(buckets), candles: JSON.stringify(candles) };
}

function expectedWindows(entry: (typeof FIXTURE)[number]) {
  const quote = ASSETS.find((a) => a.id === entry.record.quoteAssetId)!;
  return buildDiscoveryTerminalWindows({
    createdAtMs: entry.record.createdAt.getTime(),
    lastSwapAtMs: entry.record.lastSwapAt ? entry.record.lastSwapAt.getTime() : null,
    quote: { decimals: quote.decimals, isUsdStable: quote.normalizedAddress === lowerOf(USDG_ADDRESS) },
    coverage: entry.canned.coverage,
    buckets: entry.canned.buckets,
    candles: entry.canned.candles,
  }, NOW);
}

function testFixtureExpectations() {
  // Hand-checked values for the fixture both read paths are compared against.
  const usd = expectedWindows(USD);
  assert.deepEqual([usd.windows.m5.trades, usd.windows.m5.volumeUsd, usd.windows.m5.priceChangePct], [3, "2.5", "25"]);
  assert.deepEqual([usd.windows.h1.trades, usd.windows.h1.buys, usd.windows.h1.sells, usd.windows.h1.volumeUsd, usd.windows.h1.priceChangePct], [6, 4, 2, "7", "50"]);
  const eth = expectedWindows(ETH);
  assert.deepEqual([eth.windows.m5.volumeQuote, eth.windows.m5.volumeUsd, eth.windows.m5.priceChangePct, eth.windows.m5.priceChangeReason], ["1", null, null, REASON.noReference]);
  const unobserved = expectedWindows(UNOBSERVED);
  assert.deepEqual([unobserved.windows.m5.coverage, unobserved.windows.m5.trades, unobserved.windows.m5.priceChangePct, unobserved.freshness.lastSwapAt], ["unavailable", null, "25", null]);
  const young = expectedWindows(YOUNG);
  assert.deepEqual(
    [young.windows.m5.coverage, young.windows.h1.coverage, young.windows.h1.trades, young.windows.h1.volumeUsd, young.windows.h1.priceBasis, young.windows.h1.priceChangePct, young.windows.m5.priceChangePct],
    ["complete", "complete", 3, "3", "first-open", "50", "20"],
  );
  assert.equal(young.windows.h1.coveredFrom, iso(H1 + 45 * 60_000), "h1 is measured from the market's creation");
  assert.equal(young.windows.m5.coveredFrom, iso(M5), "m5 starts after the market was created: measured from the window start");
  const v4 = expectedWindows(V4);
  assert.deepEqual([v4.windows.h1.trades, v4.windows.h1.volumeUsd, v4.windows.h1.reason], [0, "0", REASON.noTrades]);
}

/* ----------------------------------------------------------------------------------------- */
/* 7. View attach rules, list semantics, pool-address normalisation                           */
/* ----------------------------------------------------------------------------------------- */

function testViewAttachRules() {
  const assets = assetMapOf();
  const venues = venueMapOf();
  const bare = marketView(V2_USD, assets, venues);
  assert.equal("windows" in bare, false, "windows is optional: never present as undefined");
  assert.equal("freshness" in bare, false);
  const metrics = expectedWindows(USD);
  const view: DiscoveryMarketView = marketView(V2_USD, assets, venues, { ...metrics });
  assert.equal(view.windows, metrics.windows);
  assert.equal(view.freshness, metrics.freshness);
  assert.equal(view.lastSwapAt, V2_USD.lastSwapAt!.toISOString());
  assert.equal(view.freshness!.lastSwapAt, view.lastSwapAt, "freshness.lastSwapAt mirrors the market's lastSwapAt");
  // Legacy 24h fields are untouched by the new extras.
  assert.equal(view.metricsCoverage, "incomplete");
  assert.equal(view.trades24h, null);
  // Type-level: the hook row and the view carry the same contract types.
  const row: DiscoveryMarketRow["windows"] = view.windows;
  const freshness: DiscoveryMarketRow["freshness"] = view.freshness;
  assert.ok(row && freshness);
  const windows: DiscoveryTerminalWindows = row;
  const m5: DiscoveryWindowMetrics = windows.m5;
  assert.equal(m5.coverage, "complete");
}

function testTerminalBoardContract() {
  assert.equal(screenerVenueParam("uniswap-v3"), "uniswap-v3");
  assert.equal(screenerVenueParam("uniswap-v2"), "uniswap-v2");
  assert.equal(screenerVenueParam("not a venue"), undefined);
  assert.deepEqual(terminalVenueArgs("uniswap-v3"), { venue: "all", venueId: "uniswap-v3" });
  assert.deepEqual(terminalVenueArgs("uniswap-v4"), { venue: "uniswap-v4" });
  assert.equal(isTerminalBoard("gainers"), true);
  assert.equal(isTerminalBoard("losers"), true);
  assert.equal(isMoversBoard("gainers"), true);
  assert.equal(isMoversBoard("volume"), false);
  assert.equal(rankableH1ChangePct({
    m5: { start: null, end: null, priceChangePct: "1", volumeQuote: "0", volumeUsd: "0", trades: 0, buys: 0, sells: 0, coverage: "complete", asOf: null, reason: null },
    h1: { start: null, end: null, priceChangePct: "9.5", volumeQuote: "1", volumeUsd: "1", trades: 1, buys: 1, sells: 0, coverage: "complete", asOf: null, reason: null },
  }), 9.5);
  assert.equal(rankableH1ChangePct({
    m5: { start: null, end: null, priceChangePct: "1", volumeQuote: null, volumeUsd: null, trades: null, buys: null, sells: null, coverage: "incomplete", asOf: null, reason: "partial" },
    h1: { start: null, end: null, priceChangePct: "9.5", volumeQuote: null, volumeUsd: null, trades: null, buys: null, sells: null, coverage: "incomplete", asOf: null, reason: "partial" },
  }), null, "incomplete 1h windows are not ranked");
  const ranked = homeCatalogQuery({
    board: "volume", venue: "all", offset: 0, limit: 50, native: false, discovery: true, allPools: true,
    venueId: "uniswap-v3", chainId: 4663, usdQuote: USDG_ADDRESS, now: new Date("2024-01-01T00:00:00.000Z"),
  });
  assert.ok(ranked.values.includes("uniswap-v3"), "future venue id is a bound parameter, not a registry edit");
  assert.doesNotMatch(ranked.text, /NOT EXISTS/, "terminal boards list every pool");
  const home = homeCatalogQuery({
    board: "volume", venue: "all", offset: 0, limit: 25, native: false, discovery: true,
    chainId: 4663, usdQuote: USDG_ADDRESS, now: new Date("2024-01-01T00:00:00.000Z"),
  });
  assert.match(home.text, /NOT EXISTS/, "home ranking still keeps one representative per pair");
}

function testListSemanticsHelpers() {
  const sp = (query: string) => new URLSearchParams(query);
  assert.equal(wantsNewMarketsFilter(sp("sort=new")), false, "sort=new is ordering only");
  assert.equal(wantsNewMarketsFilter(sp("")), false);
  assert.equal(wantsNewMarketsFilter(sp("new=1")), true);
  assert.equal(wantsNewMarketsFilter(sp("sort=new&new=1")), true);
  for (const off of ["new=0", "new=true", "new=", "new=2", "neu=1", "NEW=1"]) assert.equal(wantsNewMarketsFilter(sp(off)), false, off);
  assert.deepEqual([...DISCOVERY_LIST_SORTS], ["new"]);
  assert.equal(isDiscoveryListSort("new"), true);
  for (const other of ["volume", "", "NEW", null, undefined]) assert.equal(isDiscoveryListSort(other), false, String(other));
}

function testPoolAddressNormalisation() {
  const checksum = PAIRS.p1;
  const lower = checksum.toLowerCase();
  assert.notEqual(checksum, lower, "fixture needs a checksummed spelling that differs from lowercase");
  const expected = [lower, checksum];
  assert.deepEqual(poolAddressForms(lower), expected);
  assert.deepEqual(poolAddressForms(checksum), expected);
  assert.deepEqual(poolAddressForms(`  ${checksum}  `), expected);
  const wrongCase = `0x${checksum.slice(2).split("").map((c, i) => (i % 3 === 0 ? c.toUpperCase() : c.toLowerCase())).join("")}`;
  assert.deepEqual(poolAddressForms(wrongCase), expected, "a mis-cased address still resolves to the stored spelling");
  assert.deepEqual(poolAddressForms(V4_POOL_ID), [], "a 64-hex PoolId is not an address");
  assert.deepEqual(poolAddressForms("pepe"), []);
  assert.deepEqual(poolAddressForms("0x1234"), []);
  // The stored spelling (V2 poolAddress) is always among the forms; the old lowercase-only equality missed it.
  assert.equal(V2_USD.poolAddress, checksum);
  assert.ok(poolAddressForms(lower).includes(V2_USD.poolAddress!));
  assert.notEqual(lower, V2_USD.poolAddress);
  // The pure result filter matches every spelling, and a V4 PoolId in any hex case.
  const markets = FIXTURE.map((f) => f.record);
  const found = (q: string) => searchDiscovery({ q, assets: [], markets }).markets.map((m) => m.id);
  for (const q of [lower, checksum, wrongCase]) assert.deepEqual(found(q), [V2_USD.id], q);
  assert.deepEqual(found(V4_POOL_ID), [V4_POOL.id]);
  assert.deepEqual(found(V4_POOL_ID.toUpperCase().replace("0X", "0x")), [V4_POOL.id]);
}

/* ----------------------------------------------------------------------------------------- */
/* 8. Local and hosted read paths against fakes: identity, one statement per page, ordering   */
/* ----------------------------------------------------------------------------------------- */

type SqlLog = { text: string; values: unknown[] };
const decimal = (value: string | null) => (value === null ? null : { toFixed: () => value });
const prismaMarket = (m: DiscoveryMarketRecord) => ({ ...m, priceQuote: decimal(m.priceQuote), priceUsd: decimal(m.priceUsd), liquidityUsd: decimal(m.liquidityUsd), metricsSince: null });
const stringIds = (values: unknown[]) => values.filter((v): v is string => typeof v === "string");
const rollingRows = (ids: string[]) => ids.map((id) => ({ id, complete: true, quote: "10", usd: null, trades: 4, buys: 2, sells: 2 }));

/** A Prisma client that records every call and answers from the fixture. */
function createFakePrisma() {
  const calls: Array<{ op: string; args: unknown }> = [];
  const sql: SqlLog[] = [];
  const related = () => FIXTURE.map((f) => f.record).filter((m) => (m.baseAssetId === V2_USD.baseAssetId || m.quoteAssetId === V2_USD.baseAssetId) && m.id !== V2_USD.id);
  const fake = {
    discoveredMarket: {
      findMany: async (args: { take?: number }) => {
        calls.push({ op: "discoveredMarket.findMany", args });
        // The detail query asks for related markets with take 20; every other caller is the newest-first list/search.
        const rows = args.take === 20 ? related() : FIXTURE.map((f) => f.record);
        return rows.slice(0, args.take ?? rows.length).map(prismaMarket);
      },
      findUnique: async (args: { where: { id: string } }) => {
        calls.push({ op: "discoveredMarket.findUnique", args });
        const found = FIXTURE.find((f) => f.record.id === args.where.id);
        return found ? prismaMarket(found.record) : null;
      },
      count: async () => FIXTURE.length,
      groupBy: async () => [{ venueId: "uniswap-v2", _count: { id: 4 } }, { venueId: "uniswap-v4", _count: { id: 1 } }],
      aggregate: async () => ({ _min: { createdBlock: 1001n }, _max: { createdBlock: 1005n } }),
    },
    discoveredAsset: {
      findMany: async (args: { where?: { id?: { in?: string[] }; normalizedAddress?: string } }) => {
        calls.push({ op: "discoveredAsset.findMany", args });
        const ids = args.where?.id?.in;
        return ASSETS.filter((a) => (ids ? ids.includes(a.id) : a.normalizedAddress === args.where?.normalizedAddress));
      },
      findUnique: async (args: { where: { id: string } }) => ASSETS.find((a) => a.id === args.where.id) ?? null,
      count: async () => ASSETS.length,
    },
    marketVenue: { findMany: async () => VENUES },
    discoveredSwap: { findMany: async () => [], findFirst: async () => null, count: async () => 0 },
    discoveryIndexerState: {
      findMany: async () => [
        { venueId: "catalog-target", lastBlock: 9_100n, safeBlock: 9_100n, startBlock: 1n, updatedAt: new Date(NOW) },
        { venueId: "uniswap-v4-history", lastBlock: 9_100n, safeBlock: 9_100n, startBlock: 9_070n, updatedAt: new Date(NOW) },
      ],
    },
    $queryRaw: async (query: { text: string; values: unknown[] }) => {
      sql.push({ text: query.text, values: query.values });
      if (query.text.includes(TERMINAL_WINDOWS_QUERY_TAG)) return stringIds(query.values).map((id) => cannedRow(id, "natural"));
      if (query.text.includes("WITH recent AS")) return rollingRows(stringIds(query.values));
      throw new Error(`unexpected local SQL: ${query.text.slice(0, 80)}`);
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fake),
  };
  return { fake, calls, sql };
}

/** A node-postgres client that records every statement and answers from the fixture. */
function createFakePool() {
  const log: SqlLog[] = [];
  const pgMarket = (m: DiscoveryMarketRecord) => ({ ...m, createdBlock: String(m.createdBlock), lastSwapBlock: m.lastSwapBlock === null ? null : String(m.lastSwapBlock) });
  const all = () => FIXTURE.map((f) => f.record);
  const answer = (text: string, values: unknown[]): unknown[] => {
    // The hosted driver is exercised with text-encoded numbers/JSON; the local one with native values.
    if (text.includes(TERMINAL_WINDOWS_QUERY_TAG)) return stringIds(values).map((id) => cannedRow(id, "text"));
    if (text.includes("WITH recent AS")) return rollingRows(stringIds(values));
    if (text.includes('FROM "DiscoveredAsset" WHERE id = ANY($1::text[])')) return ASSETS.filter((a) => (values[0] as string[]).includes(a.id));
    if (text.includes('FROM "MarketVenue" WHERE id = ANY($1::text[])')) return VENUES.filter((v) => (values[0] as string[]).includes(v.id));
    if (text.includes("CROSS JOIN (VALUES (5),(60),(360),(1440))")) return [];
    if (text.includes('"LiquiditySnapshot"')) return [];
    // Added by the contract repair: the certified metrics cursor read and the last-swap provenance read. The fixture has
    // neither (no certified timestamp -> metricsAsOf null, no swaps -> provenance reasons), and neither may run after the terminal read.
    if (text.includes('FROM "DiscoveryMetricCursor" WHERE id=ANY($1::text[])')) return [];
    if (text.includes('CROSS JOIN LATERAL (SELECT id,timestamp,"baseAmount"')) return [];
    if (text.includes('FROM "DiscoveredAsset" WHERE id=$1 LIMIT 40')) return ASSETS.filter((a) => a.id === values[0]);
    if (text.trim() === 'SELECT * FROM "DiscoveredAsset" WHERE id=$1') return ASSETS.filter((a) => a.id === values[0]);
    if (text.includes("SELECT count(*)::int FROM")) return [{ count: FIXTURE.length }];
    if (text.includes('ORDER BY "createdAt" DESC,id LIMIT 50')) return all().map(pgMarket);
    if (text.includes('"lastSwapAt" IS NOT NULL AND')) return all().filter((m) => m.lastSwapAt).map(pgMarket);
    if (text.includes('"lastSwapAt" IS NULL AND')) return all().filter((m) => !m.lastSwapAt).map(pgMarket);
    if (text.includes('ORDER BY "createdBlock" DESC,"createdAt" DESC,id DESC LIMIT $6')) return all().slice(0, Number(values[5])).map(pgMarket);
    if (text.includes('SELECT * FROM "DiscoveredMarket" WHERE id=$1')) return all().filter((m) => m.id === values[0]).map(pgMarket);
    if (text.includes('SELECT id FROM "DiscoveredMarket" WHERE id=$1')) return all().filter((m) => m.id === values[0]).map((m) => ({ id: m.id }));
    if (text.includes('AND "baseAssetId"=$2 AND "quoteAssetId"=$3')) return [pgMarket(V4_POOL)];
    if (text.includes('FROM "DiscoveredSwap" WHERE "marketId"=$1')) return [];
    if (text.includes('FROM "DiscoveryIndexerState"')) return [{ venueId: "catalog-target", startBlock: "1", lastBlock: "9100", safeBlock: "9100", updatedAt: new Date(NOW) }];
    throw new Error(`unexpected hosted SQL: ${text.slice(0, 100)}`);
  };
  const client = {
    async query(text: string, values: unknown[] = []) {
      log.push({ text, values });
      const rows = answer(text, values);
      return { rows, rowCount: rows.length };
    },
  } as unknown as PoolClient;
  return { client, log };
}

const terminalStatements = (log: SqlLog[]) => log.filter((entry) => entry.text.includes(TERMINAL_WINDOWS_QUERY_TAG));
const lastIsTerminal = (log: SqlLog[]) => log[log.length - 1].text.includes(TERMINAL_WINDOWS_QUERY_TAG);
const wire = <T>(value: T): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

async function withClock<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(value?: string | number) { super(value ?? ms); }
    static now() { return ms; }
  } as DateConstructor;
  try { return await run(); } finally { globalThis.Date = RealDate; }
}

type Fakes = { local: typeof import("@/lib/discovery/queries-local"); hosted: typeof import("./discovery-api/queries"); prisma: ReturnType<typeof createFakePrisma> };
type Page = { markets: DiscoveryMarketView[] };

async function testLocalAndHostedReadPaths({ local, hosted, prisma }: Fakes) {
  await withClock(NOW, async () => {
    // ---- list ----
    prisma.sql.length = 0;
    const localList = await local.listDiscoveryMarkets({ limit: 50 });
    assert.equal(localList.count, 5);
    assert.deepEqual(localList.markets.map((m) => m.marketKey), FIXTURE.map((f) => f.record.id), "newest first");
    const listPool = createFakePool();
    const hostedList = await hosted.list(listPool.client, new URLSearchParams("limit=50")) as Page;
    assert.deepEqual(hostedList.markets.map((m) => m.marketKey), FIXTURE.map((f) => f.record.id));
    for (const entry of FIXTURE) {
      const expected = expectedWindows(entry);
      const l = localList.markets.find((m) => m.marketKey === entry.record.id)!;
      const h = hostedList.markets.find((m) => m.marketKey === entry.record.id)!;
      assert.deepEqual(l.windows, expected.windows, `local windows ${entry.record.id}`);
      assert.deepEqual(l.freshness, expected.freshness, `local freshness ${entry.record.id}`);
      assert.deepEqual(wire({ windows: h.windows, freshness: h.freshness }), wire({ windows: l.windows, freshness: l.freshness }), `hosted == local ${entry.record.id}`);
    }
    // One grouped statement per page on each path; on the hosted path it is the LAST statement
    // (a failed read aborts the request's transaction, so nothing may follow it).
    assert.equal(terminalStatements(prisma.sql).length, 1);
    assert.equal(terminalStatements(listPool.log).length, 1);
    assert.ok(lastIsTerminal(listPool.log), "terminal read is issued last (hosted list)");
    assert.deepEqual(stringIds(terminalStatements(listPool.log)[0].values), FIXTURE.map((f) => f.record.id), "every row of the page, in one statement");
    // The statement count does not grow with the page: 2 markets cost the same as 5 (no N+1).
    const smallPool = createFakePool();
    await hosted.list(smallPool.client, new URLSearchParams("limit=2"));
    assert.equal(smallPool.log.length, listPool.log.length);
    assert.equal(stringIds(terminalStatements(smallPool.log)[0].values).length, 2);

    // ---- detail (market + related markets) ----
    prisma.sql.length = 0;
    const localDetail = await local.getDiscoveryMarket(CHAIN, "uniswap-v2", PAIRS.p1.toLowerCase());
    assert.ok(localDetail);
    const detailPool = createFakePool();
    const hostedDetail = await hosted.detail(detailPool.client, V2_USD.id) as { market: DiscoveryMarketView; relatedMarkets: DiscoveryMarketView[] };
    assert.ok(hostedDetail);
    assert.equal(localDetail.relatedMarkets.length, 1);
    assert.equal(hostedDetail.relatedMarkets.length, 1);
    for (const [label, l, h, entry] of [
      ["market", localDetail.market, hostedDetail.market, USD],
      ["related", localDetail.relatedMarkets[0], hostedDetail.relatedMarkets[0], V4],
    ] as const) {
      const expected = expectedWindows(entry);
      assert.deepEqual(l.windows, expected.windows, `local detail ${label}`);
      assert.deepEqual(l.freshness, expected.freshness, `local detail freshness ${label}`);
      assert.deepEqual(wire(h.windows), wire(l.windows), `hosted detail == local detail ${label}`);
      assert.deepEqual(wire(h.freshness), wire(l.freshness), `freshness ${label}`);
    }
    assert.equal(terminalStatements(prisma.sql).length, 1, "market and related markets share one statement (local)");
    assert.equal(terminalStatements(detailPool.log).length, 1, "market and related markets share one statement (hosted)");
    assert.ok(lastIsTerminal(detailPool.log), "terminal read is issued last (hosted detail: swaps come first)");
    assert.ok(detailPool.log.findIndex((e) => e.text.includes('FROM "DiscoveredSwap"')) < detailPool.log.findIndex((e) => e.text.includes(TERMINAL_WINDOWS_QUERY_TAG)));

    // ---- search ----
    prisma.sql.length = 0;
    const localSearch = await local.searchDiscoveryApi(PAIRS.p1.toLowerCase());
    const searchPool = createFakePool();
    const hostedSearch = await hosted.search(searchPool.client, PAIRS.p1.toLowerCase()) as Page;
    assert.deepEqual(localSearch.markets.map((m) => m.marketKey), [V2_USD.id]);
    assert.deepEqual(hostedSearch.markets.map((m) => m.marketKey), [V2_USD.id]);
    assert.deepEqual(localSearch.markets[0].windows, expectedWindows(USD).windows);
    assert.deepEqual(wire(hostedSearch.markets[0].windows), wire(localSearch.markets[0].windows));
    assert.equal(terminalStatements(prisma.sql).length, 1);
    assert.equal(terminalStatements(searchPool.log).length, 1);
    assert.ok(lastIsTerminal(searchPool.log));

    // ---- a failing window read never fails the page ----
    const failing = createFakePool();
    const query = failing.client.query.bind(failing.client) as (text: string, values?: unknown[]) => Promise<unknown>;
    (failing.client as unknown as { query: unknown }).query = async (text: string, values?: unknown[]) => {
      if (text.includes(TERMINAL_WINDOWS_QUERY_TAG)) throw new Error("canceling statement due to statement timeout");
      return query(text, values);
    };
    const realError = console.error;
    console.error = () => undefined;
    let degraded: Page;
    try { degraded = await hosted.list(failing.client, new URLSearchParams("limit=50")) as Page; } finally { console.error = realError; }
    assert.equal(degraded.markets.length, 5, "the list still answers");
    for (const m of degraded.markets) {
      assert.equal(m.windows!.m5.coverage, "unavailable");
      assert.equal(m.windows!.h1.reason, REASON.readFailed);
      assert.equal(m.windows!.h1.trades, null, "a failed read is never zero");
    }

    // ---- asset payloads do not carry the new fields and never pay for them ----
    prisma.sql.length = 0;
    const localAsset = await local.getDiscoveryAsset(CHAIN, TOKENS.A);
    assert.ok(localAsset && localAsset.markets.length > 0);
    assert.ok(localAsset.markets.every((m) => !("windows" in m) && !("freshness" in m)));
    assert.equal(terminalStatements(prisma.sql).length, 0);
    const assetPool = createFakePool();
    const hostedAsset = await hosted.asset(assetPool.client, TOKENS.A) as { markets: DiscoveryMarketView[] } | null;
    assert.ok(hostedAsset && hostedAsset.markets.length > 0);
    assert.ok(hostedAsset.markets.every((m) => !("windows" in m) && !("freshness" in m)));
    assert.equal(terminalStatements(assetPool.log).length, 0);
  });
}

async function testListFlagsOnBothPaths({ local, hosted, prisma }: Fakes) {
  await withClock(NOW, async () => {
    // Local: ordering is always newest first (createdBlock, createdAt, id); the filter only for new=1.
    prisma.calls.length = 0;
    await local.listDiscoveryMarkets({ limit: 5 });
    const plain = prisma.calls.find((c) => c.op === "discoveredMarket.findMany")!.args as { where: Record<string, unknown>; orderBy: unknown };
    assert.equal("createdAt" in plain.where, false);
    assert.deepEqual(plain.orderBy, [{ createdBlock: "desc" }, { createdAt: "desc" }, { id: "desc" }]);
    prisma.calls.length = 0;
    await local.listDiscoveryMarkets({ limit: 5, neu: true });
    const filtered = prisma.calls.find((c) => c.op === "discoveredMarket.findMany")!.args as { where: { createdAt: { gte: Date } }; orderBy: unknown };
    assert.equal(filtered.where.createdAt.gte.getTime(), NOW - 7 * DAY);
    assert.deepEqual(filtered.orderBy, plain.orderBy);
    // Hosted: sort=new alone does not switch on the seven-day filter; new=1 does; ordering is identical.
    for (const [query, expectFilter] of [["sort=new", false], ["", false], ["new=1", true], ["sort=new&new=1", true], ["new=0", false]] as const) {
      const pool = createFakePool();
      await hosted.list(pool.client, new URLSearchParams(query));
      const main = pool.log.find((e) => e.text.includes('ORDER BY "createdBlock" DESC,"createdAt" DESC,id DESC LIMIT $6'))!;
      assert.equal(main.values[2], expectFilter, query);
      assert.match(main.text, /AND \(NOT \$3::boolean OR "createdAt">=now\(\)-interval '7 days'\)/);
    }
  });
}

async function testPoolSearchOnBothPaths({ local, hosted, prisma }: Fakes) {
  await withClock(NOW, async () => {
    const stored = V2_USD.poolAddress!;
    const lower = stored.toLowerCase();
    const mixed = `0x${stored.slice(2).split("").map((c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase())).join("")}`;
    for (const query of [lower, stored, mixed]) {
      // Local search: the OR carries the stored spelling for poolAddress (the old lowercase-only equality never matched it).
      prisma.calls.length = 0;
      const localResult = await local.searchDiscoveryApi(query);
      assert.deepEqual(localResult.markets.map((m) => m.marketKey), [V2_USD.id], `local ${query}`);
      const call = prisma.calls.filter((c) => c.op === "discoveredMarket.findMany")[0].args as { where: { OR: Array<Record<string, unknown>> } };
      const branch = call.where.OR.find((b) => "poolAddress" in b) as { poolAddress: { in: string[] } };
      assert.deepEqual(branch.poolAddress.in, [lower, stored], `local ${query}`);
      assert.ok(!call.where.OR.some((b) => typeof b.poolAddress === "string"), "no bare lowercase poolAddress equality");
      assert.ok(call.where.OR.some((b) => b.poolId === lower), "poolId equality (a V2 poolId is the lowercase pair address)");
      // Hosted search: poolAddress is compared against every spelling.
      const pool = createFakePool();
      const hostedResult = await hosted.search(pool.client, query) as Page;
      assert.deepEqual(hostedResult.markets.map((m) => m.marketKey), [V2_USD.id], `hosted ${query}`);
      const active = pool.log.find((e) => e.text.includes('"lastSwapAt" IS NOT NULL AND'))!;
      assert.match(active.text, /"poolAddress"=ANY\(\$\d+::text\[\]\)/);
      assert.ok(active.values.some((v) => Array.isArray(v) && v.length === 2 && v.includes(stored) && v.includes(lower)), `hosted ${query}`);
      assert.ok(active.values.includes(lower), "poolId equality against the lowercase query");
    }
    // The markets list with q goes through the same fix on the local path.
    prisma.calls.length = 0;
    await local.listDiscoveryMarkets({ q: stored, limit: 5 });
    const listCall = prisma.calls.filter((c) => c.op === "discoveredMarket.findMany")[0].args as { where: { OR: Array<Record<string, unknown>> } };
    assert.deepEqual((listCall.where.OR.find((b) => "poolAddress" in b) as { poolAddress: { in: string[] } }).poolAddress.in, [lower, stored]);
    // V4 PoolId (64 hex): matched on poolId, lowercased, in either case; no poolAddress branch (V4 has none).
    for (const query of [V4_POOL_ID, V4_POOL_ID.toUpperCase().replace("0X", "0x")]) {
      prisma.calls.length = 0;
      const localResult = await local.searchDiscoveryApi(query);
      assert.deepEqual(localResult.markets.map((m) => m.marketKey), [V4_POOL.id], `local ${query}`);
      const call = prisma.calls.filter((c) => c.op === "discoveredMarket.findMany")[0].args as { where: { OR: Array<Record<string, unknown>> } };
      assert.ok(call.where.OR.some((b) => b.poolId === V4_POOL_ID), "lowercased PoolId");
      assert.ok(!call.where.OR.some((b) => "poolAddress" in b), "no poolAddress branch for a PoolId");
      const pool = createFakePool();
      const hostedResult = await hosted.search(pool.client, query) as Page;
      assert.deepEqual(hostedResult.markets.map((m) => m.marketKey), [V4_POOL.id], `hosted ${query}`);
      const active = pool.log.find((e) => e.text.includes('"lastSwapAt" IS NOT NULL AND'))!;
      assert.ok(active.values.includes(V4_POOL_ID), "the lowercased PoolId is the bound value");
      assert.ok(active.values.some((v) => Array.isArray(v) && v.length === 0), "poolAddress forms are empty for a PoolId");
    }
  });
}

async function testStatusShape({ local, hosted }: Fakes) {
  const keys = ["chainId", "markets", "assets", "swaps", "marketsByVenue", "earliestCreatedBlock", "latestCreatedBlock", "history", "checkpoints", "readOnly", "tradingEnabled"];
  const localStatus = await local.discoveryStatus();
  const hostedStatus = wire(await hosted.status(createFakePool().client)) as DiscoveryStatus;
  for (const status of [localStatus, hostedStatus]) {
    for (const key of keys) assert.ok(key in status, key);
    for (const key of ["targetEnd", "v4Last", "v2Last", "v4Complete", "v2Complete"]) assert.ok(key in status.history, key);
    assert.equal(status.readOnly, true);
    assert.equal(status.tradingEnabled, false);
    for (const checkpoint of status.checkpoints) assert.equal(typeof checkpoint.updatedAt, "string");
  }
  // Type-level: the local implementation conforms to the client's DiscoveryStatus (the route's extras are optional).
  const fromLocal: DiscoveryStatus = { ...localStatus, readOnly: true, tradingEnabled: false };
  assert.equal(fromLocal.chainId, hostedStatus.chainId);
  assert.equal(hostedStatus.countsUnavailable, true);
  assert.equal(hostedStatus.markets, null);
  assert.equal(typeof fromLocal.markets, "number");
}

/* ----------------------------------------------------------------------------------------- */
/* 9. Routes: sort=new vs new=1, candle intervals                                             */
/* ----------------------------------------------------------------------------------------- */

async function testRoutes({ prisma }: Fakes) {
  const marketsRoute = await import("@/app/api/discovery/markets/route");
  const candlesRoute = await import("@/app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
  const originalFetch = globalThis.fetch;
  const env = { ...process.env };
  const seen: URL[] = [];
  try {
    process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.fixture.example.org/";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "fixture-discovery-".repeat(4);
    globalThis.fetch = async (request) => {
      const url = new URL(String(request));
      seen.push(url);
      return Response.json(url.pathname.endsWith("/candles") ? { interval: url.searchParams.get("interval"), candles: [] } : { markets: [], count: 0, nextCursor: null });
    };
    const get = async (query: string) => {
      seen.length = 0;
      const response = await marketsRoute.GET(new NextRequest(`http://localhost/api/discovery/markets${query}`));
      return { status: response.status, url: seen[0], calls: seen.length };
    };
    // Hosted forwarding: `sort` is never forwarded; `neu` never leaks; only new=1 turns the filter on.
    const sortOnly = await get("?sort=new&limit=7");
    assert.equal(sortOnly.status, 200);
    assert.equal(sortOnly.url.pathname, "/markets");
    assert.equal(sortOnly.url.searchParams.has("new"), false, "sort=new must not switch on the seven-day filter");
    assert.equal(sortOnly.url.searchParams.has("sort"), false);
    assert.equal(sortOnly.url.searchParams.has("neu"), false);
    assert.equal(sortOnly.url.searchParams.get("limit"), "7");
    const filter = await get("?new=1");
    assert.equal(filter.url.searchParams.get("new"), "1");
    assert.equal(filter.url.searchParams.has("neu"), false);
    const both = await get("?sort=new&new=1&venue=uniswap-v4");
    assert.equal(both.url.searchParams.get("new"), "1");
    assert.equal(both.url.searchParams.get("venue"), "uniswap-v4");
    assert.equal((await get("?new=true")).url.searchParams.has("new"), false);
    assert.equal((await get("")).url.searchParams.has("new"), false);
    assert.equal((await get("?q=pepe")).url.searchParams.get("q"), "pepe");
    // Unknown sorts are rejected before any read.
    const bad = await get("?sort=volume");
    assert.equal(bad.status, 400);
    assert.equal(bad.calls, 0);
    const hostedVolume = await get("?board=volume");
    assert.equal(hostedVolume.status, 200);
    assert.equal(hostedVolume.calls, 1, "hosted Volume falls back to newest-first catalog with ranking unavailable");
    assert.equal(hostedVolume.url.pathname, "/markets");
    assert.equal(hostedVolume.url.searchParams.has("board"), false);
    const hostedBody = await marketsRoute.GET(new NextRequest("http://localhost/api/discovery/markets?board=trending"));
    const hostedJson = await hostedBody.json() as { ranking?: string; markets?: unknown[]; board?: string; rankingReason?: string | null };
    assert.equal(hostedJson.ranking, "unavailable");
    assert.equal(hostedJson.board, "trending");
    assert.ok(Array.isArray(hostedJson.markets), "hosted ranked boards return a markets array (table payload), not an essay-only page");
    assert.ok(typeof hostedJson.rankingReason === "string" && hostedJson.rankingReason.length > 0);
    for (const movers of ["gainers", "losers"] as const) {
      const hostedMovers = await get(`?board=${movers}`);
      assert.equal(hostedMovers.status, 200);
      assert.equal(hostedMovers.calls, 1, `hosted ${movers} falls back to newest-first catalog with ranking unavailable`);
      assert.equal(hostedMovers.url.pathname, "/markets");
      const moversBody = await marketsRoute.GET(new NextRequest(`http://localhost/api/discovery/markets?board=${movers}`));
      const moversJson = await moversBody.json() as { ranking?: string; markets?: unknown[]; board?: string };
      assert.equal(moversJson.ranking, "unavailable");
      assert.equal(moversJson.board, movers);
      assert.ok(Array.isArray(moversJson.markets), `hosted ${movers} returns a markets array for the screener table`);
    }
    const hostedNew = await get("?board=new");
    assert.equal(hostedNew.url.searchParams.get("new"), "1");
    assert.equal(hostedNew.url.searchParams.has("board"), false);
    const hostedFilter = await get("?minLiq=10");
    assert.equal(hostedFilter.calls, 0, "liquidity filters are not applied by coercing null to zero on the hosted list");
    // Candles: 5m default, 1h, temporary 1d; everything else is a clear 400 and no read.
    const candles = async (query: string) => {
      seen.length = 0;
      const poolId = PAIRS.p1.toLowerCase();
      const response = await candlesRoute.GET(new NextRequest(`http://localhost/api/discovery/markets/4663/uniswap-v2/${poolId}/candles${query}`), {
        params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId }),
      });
      return { status: response.status, body: await response.json() as { error?: string }, url: seen[0], calls: seen.length };
    };
    const byDefault = await candles("");
    assert.equal(byDefault.status, 200);
    assert.equal(byDefault.url.searchParams.get("interval"), "5m");
    assert.equal((await candles("?interval=1h&limit=10")).url.searchParams.get("interval"), "1h");
    assert.equal((await candles("?interval=5m")).status, 200);
    assert.equal((await candles("?interval=1d")).status, 200, "temporary exception for the existing chart");
    for (const interval of ["15m", "4h", "1m", "1w", "", "2h", "5M", "5m;drop"]) {
      const rejected = await candles(`?interval=${encodeURIComponent(interval)}`);
      assert.equal(rejected.status, 400, interval);
      assert.equal(rejected.calls, 0, `${interval}: no read`);
      assert.match(rejected.body.error ?? "", /Unsupported interval\. Supported: 5m, 1h/);
    }
    // Local mode: the same flags reach the Prisma query and every list row carries windows.
    delete process.env.PAIRFI_DISCOVERY_API_URL;
    delete process.env.PAIRFI_DISCOVERY_API_TOKEN;
    delete process.env.VERCEL;
    delete process.env.PAIRFI_NATIVE_API_URL;
    // Fail-closed local reads require the URL even when Prisma is swapped for a fake client.
    process.env.DISCOVERY_DATABASE_URL = process.env.DISCOVERY_DATABASE_URL?.trim() || "postgresql://fixture:fixture@127.0.0.1:5432/fixture";
    await withClock(NOW, async () => {
      for (const [query, filtered] of [["?sort=new", false], ["?new=1", true], ["?sort=new&new=1", true]] as const) {
        prisma.calls.length = 0;
        const response = await marketsRoute.GET(new NextRequest(`http://localhost/api/discovery/markets${query}`));
        assert.equal(response.status, 200);
        const args = prisma.calls.find((c) => c.op === "discoveredMarket.findMany")!.args as { where: Record<string, unknown> };
        assert.equal("createdAt" in args.where, filtered, query);
        const body = await response.json() as { markets: Array<{ windows?: DiscoveryTerminalWindows }> };
        assert.equal(body.markets.length, 5);
        assert.ok(body.markets.every((m) => m.windows && m.windows.m5 && m.windows.h1), "every list row carries windows");
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
}

/* ----------------------------------------------------------------------------------------- */
/* 10. Source boundaries                                                                      */
/* ----------------------------------------------------------------------------------------- */

function testSourceBoundaries() {
  const pure = read("lib/discovery/terminal-metrics.ts");
  const imports = [...pure.matchAll(/^import .*? from "([^"]+)";/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ["@/lib/decimal-plain", "@/lib/home/change", "@/lib/intel/terminal/types"], "pure and client-safe: only pure imports");
  assert.doesNotMatch(pure, /@prisma|generated\/prisma|@\/lib\/db|"node:|from "pg"|process\.env|\$queryRaw/);
  const sqlModule = read("lib/discovery/terminal-metrics-sql.ts");
  const used = new Set([...sqlModule.matchAll(/Prisma\.(\w+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), ["Sql", "join", "sql"], "only helpers the hosted bundle provides (Prisma.sql, Prisma.join) plus the Sql type");
  const hostedSource = read("scripts/discovery-api/queries.ts");
  assert.match(hostedSource, /pairRankRepresentativeSql\(venue\)/);
  assert.match(hostedSource, /slice\(0,limit\)/);
  assert.doesNotMatch(hostedSource, /sp\.get\(['"]sort['"]\)/, "hosted list must not read `sort`");
  const dispatcher = read("lib/discovery/queries.ts");
  for (const forbidden of ["fillRecentSwapsIfEmpty", 'from "./on-demand"', "persistEngine"]) assert.ok(!dispatcher.includes(forbidden), forbidden);
  assert.doesNotMatch(dispatcher, /\.\.\.params,\s*new:/, "the dispatcher must not spread `neu` into the hosted URL");
  const marketsRoute = read("app/api/discovery/markets/route.ts");
  assert.doesNotMatch(marketsRoute, /sp\.get\("sort"\)\s*===\s*"new"/);
  assert.match(marketsRoute, /wantsNewMarketsFilter\(sp\)/);
  const candlesRoute = read("app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route.ts");
  assert.match(candlesRoute, /isTerminalChartInterval\(interval\)/);
  assert.doesNotMatch(candlesRoute, /DISCOVERY_INTERVALS/);
  const searchRoute = read("app/api/discovery/search/route.ts");
  assert.match(searchRoute, /if \(q\.length < 1\) return json\(\{ markets: \[\], assets: \[\] \}\)/);
  assert.match(searchRoute, /return error\([\s\S]*503\)/);
  assert.doesNotMatch(searchRoute, /markets:\s*\[\],\s*assets:\s*\[\],\s*error:/);
  // The legacy 24h fields are still produced (this change is additive).
  const view = read("lib/discovery/view.ts");
  for (const field of ["volume24hUsd", "trades24h", "buys24h", "sells24h", "metricsCoverage", "metricsAsOf"]) assert.ok(view.includes(field), field);
  assert.match(view, /liquidity: null/);
}

/* ----------------------------------------------------------------------------------------- */

async function main() {
  testChartIntervals();
  testWindowGeometry();
  testBucketEdges();
  testMeasuredZeroUnavailableIncomplete();
  testCompleteIsTheExistingPredicate();
  testYoungMarketCoveragePredicate();
  testYoungMarketWindows();
  testPriceChange();
  testReferencePriceRules();
  testUsdAndDecimals();
  testReasonInvariants();
  testFreshnessAndAvailability();
  testUnreadableBuckets();
  testSqlTextAndParameters();
  await testSharedReader();
  testFixtureExpectations();
  testViewAttachRules();
  testTerminalBoardContract();
  testListSemanticsHelpers();
  testPoolAddressNormalisation();
  testSourceBoundaries();

  // Read paths: the local path runs against a fake Prisma client (installed before first use), the
  // hosted path against a fake node-postgres client. Neither opens a connection.
  const saved = { ...process.env };
  const configDir = mkdtempSync(join(tmpdir(), "pairfi-layer1-"));
  try {
    delete process.env.VERCEL;
    delete process.env.PAIRFI_NATIVE_API_URL;
    delete process.env.PAIRFI_DISCOVERY_API_URL;
    const prisma = createFakePrisma();
    (globalThis as typeof globalThis & { prisma?: unknown }).prisma = prisma.fake;
    const { setDiscoveryDatabaseForTests } = await import("@/lib/discovery/db");
    setDiscoveryDatabaseForTests(prisma.fake as never);
    // The hosted module reads a database config file at import; hand it a throwaway one (never connected).
    const configPath = join(configDir, "postgres.json");
    writeFileSync(configPath, JSON.stringify({ user: "fixture", password: "fixture", database: "fixture" }));
    process.env.PAIRFI_API_DB_CONFIG = configPath;
    const fakes: Fakes = { local: await import("@/lib/discovery/queries-local"), hosted: await import("./discovery-api/queries"), prisma };
    await testLocalAndHostedReadPaths(fakes);
    await testListFlagsOnBothPaths(fakes);
    await testPoolSearchOnBothPaths(fakes);
    await testStatusShape(fakes);
    await testRoutes(fakes);
  } finally {
    const { setDiscoveryDatabaseForTests } = await import("@/lib/discovery/db");
    setDiscoveryDatabaseForTests(null);
    rmSync(configDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
  console.log("validate-layer1-metrics: ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
