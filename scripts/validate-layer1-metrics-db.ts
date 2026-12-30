/**
 * Layer 1 terminal window metrics against a REAL PostgreSQL: the integration counterpart of
 * scripts/validate-layer1-metrics.ts (which only uses fakes).
 *
 * WHY. `terminalWindowsQuery` (lib/discovery/terminal-metrics-sql.ts) is one grouped statement with
 * jsonb_agg, a correlated candle subquery and a parenthesised `UNION ALL ... ORDER BY ... LIMIT 1`. One
 * syntax or typing mistake would not crash anything: `readTerminalWindows` degrades to "unavailable
 * (window metrics could not be read)" for EVERY market. Only a real database proves the statement runs
 * and means what the contract says.
 *
 * RUN IT ONLY THROUGH THE THROWAWAY HARNESS (fresh loopback-only cluster, deleted afterwards):
 *   /tmp/pairfi-layer1/lead-db.sh <new-tag> validate-layer1-metrics-db
 * It sets PAIRFI_TEST_DATABASE_URL=postgresql://pairfi_test@127.0.0.1:<port>/pairfi_layer1_metrics_db.
 * This script FAILS (never skips) without it, and refuses any other host or database name.
 *
 * WHAT IT DOES
 *   1. Applies every prisma/migrations/*\/migration.sql to the EMPTY database, seeds inline fixtures
 *      through a Prisma client (pg adapter): venue cursors, V2 and V4 markets, 5-minute metric buckets and
 *      5m candles. Fixtures exist only inside this file.
 *   2. (a) the statement alone: exact bucket and candle windows (start included, end excluded, the single
 *      latest candle before the hour); (b) `readTerminalWindows` over a Prisma `$queryRaw` runner for 50
 *      ids at once, for all of them, and for each id alone, against LITERAL expectations that were derived
 *      by hand and are also checked against `buildDiscoveryTerminalWindows` on hand-built inputs;
 *      (c) the same under a SELECT-only role, which also proves no statement writes.
 *   3. The LOCAL read path (`listDiscoveryMarkets`, `getDiscoveryMarket`, `searchDiscoveryApi`, and the
 *      real route handlers): windows + freshness on list rows, detail, related markets and search
 *      results; `sort=new` alone does not filter, `new=1` does; pool-address search (lowercase and
 *      EIP-55) and V4 PoolId search.
 *   4. The HOSTED read path (scripts/discovery-api/queries.ts) driven with a node-postgres handle inside
 *      the hosted service's `BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ` transaction and its pool
 *      options: identical windows/freshness to the local path, the terminal statement is the LAST statement,
 *      and a genuinely aborted transaction still answers (windows unavailable, COMMIT acts as ROLLBACK).
 *
 * HOW THE HOSTED MODULE IS LOADED WITHOUT RUNNING scripts/discovery-api/db.ts. queries.ts statically
 * imports `./db`, and db.ts reads /root/.config/pairfi/postgres.json and creates a Pool when it is loaded.
 * It must never run here, so a stand-in module (same `rows` / `sqlRows` semantics, over the handle this
 * test supplies) is placed in Node's CommonJS module cache under db.ts's real path BEFORE queries.ts is
 * imported, and PAIRFI_API_DB_CONFIG points at a file that does not exist as a tripwire.
 *
 * TIME. `now` is fixed at 2026-01-15T12:07:30Z, so end = 12:05, m5 = [12:00, 12:05), h1 = [11:05, 12:05).
 * Only the calls under test run under the fixed clock. The process runs with TZ=UTC, the same assumption
 * the hosted service makes (node-postgres serialises Date parameters in local time, and `timestamp`
 * columns ignore the offset).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { Client, Pool, type PoolClient } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { getAddress } from "viem";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { setDiscoveryDatabaseForTests } from "@/lib/discovery/db";
import {
  TERMINAL_WINDOW_REASONS,
  buildDiscoveryTerminalWindows,
  type DiscoveryMarketWindowMetrics,
  type DiscoveryWindowMetrics,
  type TerminalWindowInput,
} from "@/lib/discovery/terminal-metrics";
import {
  TERMINAL_WINDOWS_QUERY_TAG,
  readTerminalWindows,
  terminalWindowsQuery,
  type TerminalSqlRunner,
  type TerminalWindowAsset,
  type TerminalWindowMarket,
  type TerminalWindowsRow,
} from "@/lib/discovery/terminal-metrics-sql";
import type { DiscoveryMarketView } from "@/lib/discovery/view";

const DATABASE = "pairfi_layer1_metrics_db";
/** Cluster-wide SELECT-only role used for the read paths. Not `pairfi_reader`: another validator owns that name. */
const READER_ROLE = "pairfi_l1_metrics_reader";
const CHAIN = 4663;
const RealDate = Date;

/* ----------------------------------------------------------------------------------------- */
/* Time                                                                                       */
/* ----------------------------------------------------------------------------------------- */

const NOW = RealDate.parse("2026-01-15T12:07:30.000Z");
const NOW_ISO = "2026-01-15T12:07:30.000Z";
const END_ISO = "2026-01-15T12:05:00.000Z"; // floor(now / 5 min) * 5 min
const M5_ISO = "2026-01-15T12:00:00.000Z"; //   m5 = [12:00, 12:05)
const H1_ISO = "2026-01-15T11:05:00.000Z"; //   h1 = [11:05, 12:05)
const at = (hms: string, day = 15) => `2026-01-${String(day).padStart(2, "0")}T${hms}.000Z`;
const ms = (iso: string) => RealDate.parse(iso);

/** Fixes `new Date()` and `Date.now()`; every other constructor form (pg's date parser) is forwarded. */
function fixedDate(instant: number): DateConstructor {
  return new Proxy(RealDate, {
    construct: (target, args) => Reflect.construct(target, args.length ? args : [instant]) as object,
    get: (target, key, receiver) => (key === "now" ? () => instant : Reflect.get(target, key, receiver)),
    apply: () => new RealDate(instant).toString(),
  }) as DateConstructor;
}
async function withClock<T>(instant: number, run: () => Promise<T>): Promise<T> {
  globalThis.Date = fixedDate(instant);
  try { return await run(); } finally { globalThis.Date = RealDate; }
}

/* ----------------------------------------------------------------------------------------- */
/* Fixtures (inline, test-only)                                                               */
/* ----------------------------------------------------------------------------------------- */

type Quote = "USDG" | "WETH" | "NODEC";
const QUOTES: Record<Quote, { address: string; decimals: number | null; symbol: string }> = {
  USDG: { address: USDG_ADDRESS, decimals: 6, symbol: "USDG" },
  WETH: { address: WETH_ADDRESS, decimals: 18, symbol: "WETH" },
  NODEC: { address: getAddress(`0x${(0x9000).toString(16).padStart(40, "0")}`), decimals: null, symbol: "NODEC" },
};

type Bucket = readonly [openTime: string, quoteAmount: string, trades: number, buys: number, sells: number];
type Candle = readonly [interval: string, openTime: string, open: string, close: string];
type Spec = {
  key: string;
  venue: string;
  poolId: string;
  poolAddress: string | null;
  base: string;
  quote: Quote;
  createdAt: string;
  metricsSince: string | null;
  lastSwapAt: string | null;
  buckets: readonly Bucket[];
  candles: readonly Candle[];
};
type Fx = Spec & { id: string; block: number; baseAssetId: string; quoteAssetId: string };

/** Metrics cursors by venue. `null` = the venue has no cursor row at all. */
const CURSORS: Record<string, { since: string | null; through: string } | null> = {
  "uniswap-v2": { since: at("00:00:00", 14), through: at("12:06:30") }, //            healthy
  "uniswap-v4": { since: at("00:00:00", 14), through: END_ISO }, //                   through == end exactly (inclusive)
  "fx-since-in-hour": { since: at("11:30:00"), through: at("12:06:00") }, //          certified only from inside the hour
  "fx-since-at-start": { since: H1_ISO, through: END_ISO }, //                        certified from exactly the h1 start
  "fx-behind-inside": { since: at("00:00:00", 14), through: at("12:02:00") }, //      stream behind, inside the m5 window
  "fx-behind-before": { since: at("00:00:00", 14), through: at("11:58:00") }, //      stream behind, before the m5 window
  "fx-uncertified": { since: null, through: at("12:06:00") }, //                      cursor exists but is not certified
  "fx-no-cursor": null, //                                                            no cursor row
};

/** A V2 pair address that EIP-55 spells with capitals, so lowercase and checksummed searches differ. */
function v2Pool(seed: number): { poolId: string; poolAddress: string } {
  for (let n = seed; ; n += 1000) {
    const lower = `0xc0ffee${n.toString(16).padStart(34, "0")}`;
    const checksum = getAddress(lower);
    if (checksum !== lower) return { poolId: lower, poolAddress: checksum };
  }
}
const v4Pool = (label: string) => ({ poolId: `0x${createHash("sha256").update(label).digest("hex")}`, poolAddress: null });
const tokenAddress = (n: number) => getAddress(`0x${(0x1000 + n).toString(16).padStart(40, "0")}`);
const BASE_NAMES = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "Z", "ODD", "STALE", "FRESH"];
const BASES = Object.fromEntries(BASE_NAMES.map((name, i) => [name, tokenAddress(i + 1)])) as Record<string, string>;
const assetId = (address: string) => `${CHAIN}:${address.toLowerCase()}`;

const SPECS: Spec[] = [];
// 40 fillers (older), alternating V2 / V4, one distinct bucket each: they make the 50-id batches real and
// would expose any cross-contamination between markets in the grouped statement.
for (let i = 0; i < 40; i += 1) {
  SPECS.push({
    key: `FILL_${String(i).padStart(2, "0")}`,
    venue: i % 2 ? "uniswap-v4" : "uniswap-v2",
    ...(i % 2 ? v4Pool(`filler-${i}`) : v2Pool(100 + i)),
    base: "Z", quote: "USDG",
    createdAt: new RealDate(ms(at("12:00:00", 14)) + i * 60_000).toISOString(),
    metricsSince: at("06:00:00", 14),
    lastSwapAt: null,
    buckets: [[M5_ISO, String((i + 1) * 1_000_000), i + 1, i + 1, 0]],
    candles: [],
  });
}
SPECS.push(
  {
    // An old market with trades. Boundary rows on both sides: 11:05 is the h1 start (included), 12:00 the m5
    // start (included), 12:05 the end (excluded), 11:00 is before the hour (24h only).
    key: "OLD_TRADES", venue: "uniswap-v2", ...v2Pool(1), base: "A", quote: "USDG",
    createdAt: at("09:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: at("12:03:10"),
    buckets: [
      [at("11:00:00"), "9000000000", 99, 99, 0],
      [at("11:05:00"), "1500000", 2, 1, 1],
      [at("11:30:00"), "2250000", 3, 2, 1],
      [at("11:55:00"), "1000000", 1, 1, 0],
      [at("12:00:00"), "4000000", 5, 3, 2],
      [at("12:05:00"), "8000000000", 88, 88, 0],
    ],
    candles: [
      ["5m", at("10:55:00"), "0.80", "0.85"], //   older than the latest candle before the hour: never read
      ["5m", at("11:00:00"), "0.90", "1.00"], //   the latest candle before h1 start: the h1 reference
      ["5m", at("11:05:00"), "1.00", "1.02"], //   exactly h1 start: inside the window
      ["5m", at("11:30:00"), "1.02", "1.10"],
      ["5m", at("11:55:00"), "1.10", "1.20"], //   the m5 reference
      ["5m", at("12:00:00"), "1.20", "1.50"],
      ["5m", at("12:05:00"), "1.50", "9.00"], //   opens at the end: still open, never read
      ["1h", at("11:00:00"), "100", "200"], //     other intervals are never used for the windows
      ["1h", at("12:00:00"), "200", "300"],
      ["1d", at("00:00:00"), "50", "60"],
    ],
  },
  {
    // Complete coverage, no buckets in the hour: a measured zero. It shares the base token with OLD_TRADES,
    // so it is OLD_TRADES's related market.
    key: "OLD_EMPTY", venue: "uniswap-v4", ...v4Pool("old-empty"), base: "A", quote: "USDG",
    createdAt: at("00:00:00", 12), metricsSince: at("10:00:00", 13), lastSwapAt: at("08:00:00", 14),
    buckets: [],
    candles: [["5m", at("08:00:00"), "2.0", "2.0"]],
  },
  {
    // Created and first observed at 11:50, inside the hour: measured from birth.
    key: "YOUNG_OK", venue: "uniswap-v2", ...v2Pool(2), base: "B", quote: "USDG",
    createdAt: at("11:50:00"), metricsSince: at("11:50:00"), lastSwapAt: at("12:03:40"),
    buckets: [
      [at("11:50:00"), "1000000", 1, 1, 0],
      [at("11:55:00"), "2000000", 2, 1, 1],
      [at("12:00:00"), "3000000", 3, 2, 1],
    ],
    candles: [
      ["5m", at("11:50:00"), "2.00", "2.50"],
      ["5m", at("11:55:00"), "2.50", "2.40"],
      ["5m", at("12:00:00"), "2.40", "3.00"],
    ],
  },
  {
    // Created at 12:03:20, inside the m5 window: both windows are measured from 12:03:20.
    key: "YOUNG_M5", venue: "uniswap-v4", ...v4Pool("young-m5"), base: "C", quote: "USDG",
    createdAt: at("12:03:20"), metricsSince: at("12:03:00"), lastSwapAt: at("12:04:10"),
    buckets: [[at("12:00:00"), "5000000", 2, 2, 0]],
    candles: [["5m", at("12:00:00"), "0.10", "0.15"]],
  },
  {
    // Created after the window end: it did not exist, whatever the rows say.
    key: "NOT_CREATED", venue: "uniswap-v2", ...v2Pool(3), base: "D", quote: "USDG",
    createdAt: at("12:06:00"), metricsSince: at("12:06:00"), lastSwapAt: null,
    buckets: [[at("12:05:00"), "1000000", 1, 1, 0]],
    candles: [["5m", at("12:05:00"), "1", "1"]],
  },
  {
    // First observed by the stream (12:02) long after its creation: coverage is never backdated.
    key: "LATE_DISCOVERED", venue: "uniswap-v2", ...v2Pool(4), base: "E", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("12:02:00"), lastSwapAt: at("12:04:00"),
    buckets: [[at("12:00:00"), "7000000", 7, 4, 3]],
    candles: [
      ["5m", at("11:55:00"), "1.0", "1.0"],
      ["5m", at("12:00:00"), "1.0", "2.0"],
    ],
  },
  {
    key: "NO_CURSOR", venue: "fx-no-cursor", ...v2Pool(5), base: "F", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [[at("12:00:00"), "1000000", 1, 1, 0]],
    candles: [],
  },
  {
    key: "UNOBSERVED", venue: "uniswap-v2", ...v2Pool(6), base: "G", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: null, lastSwapAt: null,
    buckets: [[at("12:00:00"), "1000000", 1, 1, 0]],
    candles: [
      ["5m", at("11:55:00"), "4", "4"],
      ["5m", at("12:00:00"), "4", "5"],
    ],
  },
  {
    // A non-USD-stable quote with 18 decimals, and a 30-digit raw amount that must stay exact.
    key: "ETH_QUOTE", venue: "uniswap-v2", ...v2Pool(7), base: "H", quote: "WETH",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: at("12:01:00"),
    buckets: [
      [at("11:30:00"), "123456789012345678901234567890", 1, 1, 0],
      [at("12:00:00"), "2500000000000000000", 2, 1, 1],
    ],
    candles: [
      ["5m", at("11:00:00"), "0.0004", "0.0004"],
      ["5m", at("11:55:00"), "0.0005", "0.0005"],
      ["5m", at("12:00:00"), "0.0005", "0.00055"],
    ],
  },
  {
    key: "NO_DECIMALS", venue: "uniswap-v2", ...v2Pool(8), base: "I", quote: "NODEC",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [[at("12:00:00"), "1234", 2, 2, 0]],
    candles: [],
  },
  {
    key: "UNCERTIFIED", venue: "fx-uncertified", ...v2Pool(9), base: "J", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [[at("12:00:00"), "1000000", 1, 1, 0]],
    candles: [],
  },
  {
    key: "BEHIND_INSIDE", venue: "fx-behind-inside", ...v2Pool(10), base: "K", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [[at("12:00:00"), "1000000", 1, 1, 0]],
    candles: [],
  },
  {
    key: "BEHIND_BEFORE", venue: "fx-behind-before", ...v2Pool(11), base: "Z", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [[at("11:30:00"), "1000000", 1, 1, 0]],
    candles: [],
  },
  {
    key: "SINCE_IN_HOUR", venue: "fx-since-in-hour", ...v2Pool(12), base: "Z", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [[at("12:00:00"), "1000000", 1, 1, 0]],
    candles: [],
  },
  {
    // Both the cursor and the market are certified from exactly the h1 start: complete (inclusive edge).
    key: "AT_START", venue: "fx-since-at-start", ...v2Pool(13), base: "Z", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: H1_ISO, lastSwapAt: null,
    buckets: [
      [H1_ISO, "2000000", 2, 1, 1],
      [M5_ISO, "1000000", 1, 1, 0],
    ],
    candles: [],
  },
  {
    // poolId is NOT the lowercase pool address, so only the poolAddress branch of a pool-address search finds it.
    key: "ODD_POOL", venue: "uniswap-v2", poolId: `0x0dd${"0".repeat(36)}1`, poolAddress: v2Pool(50).poolAddress,
    base: "ODD", quote: "USDG",
    createdAt: at("00:00:00", 13), metricsSince: at("10:00:00", 13), lastSwapAt: null,
    buckets: [],
    candles: [],
  },
  {
    // Twelve days old: only `new=1` (seven days) leaves it out; `sort=new` must not.
    key: "STALE", venue: "uniswap-v2", ...v2Pool(14), base: "STALE", quote: "USDG",
    createdAt: at("00:00:00", 3), metricsSince: at("00:00:00", 4), lastSwapAt: null,
    buckets: [],
    candles: [],
  },
  {
    // Created an hour before the REAL now (the hosted `new=1` filter uses PostgreSQL's now()).
    key: "FRESH_REAL", venue: "uniswap-v2", ...v2Pool(15), base: "FRESH", quote: "USDG",
    createdAt: new RealDate(RealDate.now() - 3_600_000).toISOString(),
    metricsSince: new RealDate(RealDate.now() - 3_600_000).toISOString(), lastSwapAt: null,
    buckets: [],
    candles: [],
  },
);
const FIXTURES: Fx[] = SPECS.map((spec, index) => ({
  ...spec,
  id: `${CHAIN}:${spec.venue}:${spec.poolId}`,
  block: 5000 + index,
  baseAssetId: assetId(BASES[spec.base]),
  quoteAssetId: assetId(QUOTES[spec.quote].address),
}));
const BY_KEY = new Map(FIXTURES.map((fx) => [fx.key, fx]));
const fx = (key: string): Fx => {
  const found = BY_KEY.get(key);
  assert.ok(found, `unknown fixture ${key}`);
  return found;
};
assert.equal(new Set(FIXTURES.map((f) => f.id)).size, FIXTURES.length, "fixture ids are unique");
/** 18 scenario markets + 32 fillers = exactly 50 ids for the "50 at once" statement. */
const BATCH_50 = [...FIXTURES.filter((f) => !f.key.startsWith("FILL_")), ...FIXTURES.filter((f) => f.key.startsWith("FILL_")).slice(0, 50 - (FIXTURES.length - 40))];

/* ----------------------------------------------------------------------------------------- */
/* Literal expectations (derived by hand from the contract; no builder involved)              */
/* ----------------------------------------------------------------------------------------- */

const R = {
  noCursor: "metrics stream has no coverage record for this venue",
  streamUncertified: "metrics stream coverage is not currently certified for this venue",
  marketUnobserved: "market has not been observed by the live metrics stream yet",
  beginsInside: "metrics coverage begins inside this window",
  streamBehind: "metrics stream has not yet reached the end of this window",
  streamBehindWindow: "metrics stream has not yet reached this window",
  readFailed: "window metrics could not be read (temporarily unavailable)",
  quoteDecimalsUnknown: "quote asset decimals are unknown",
  noTrades: "no trades in this window",
  noCandles: "no candles in this window",
  candlesMissing: "trades in this window have no candle data",
  marketNotCreated: "market did not exist in this window",
  noReference: "no earlier candle in retained history to anchor the starting price",
  usdNotStable: "USD volume unavailable: quote asset is not a recognised USD stable",
} as const;

type Wm = DiscoveryWindowMetrics;
function win(start: string, o: Partial<Wm> & Pick<Wm, "coverage">): Wm {
  return {
    start, end: END_ISO, priceChangePct: null, volumeQuote: null, volumeUsd: null, trades: null, buys: null, sells: null,
    asOf: null, coveredFrom: null, reason: null, priceChangeReason: null, volumeUsdReason: null, priceBasis: null, ...o,
  };
}
/** Complete: counts are real; `coveredFrom` is the window start unless the market is younger. */
const done = (start: string, o: Partial<Wm> = {}) => win(start, { coverage: "complete", asOf: END_ISO, coveredFrom: start, ...o });
/** Incomplete / unavailable: every count and volume is null; `reason` explains it. */
const withheld = (start: string, coverage: "incomplete" | "unavailable", reason: string, o: Partial<Wm> = {}) =>
  win(start, { coverage, reason, volumeUsdReason: reason, priceChangeReason: R.noCandles, ...o });
const measuredZero = (start: string) => done(start, { volumeQuote: "0", volumeUsd: "0", trades: 0, buys: 0, sells: 0, reason: R.noTrades, priceChangeReason: R.noTrades });
const unborn = (start: string) => withheld(start, "unavailable", R.marketNotCreated, { priceChangeReason: R.marketNotCreated });
const fresh = (lastSwapAt: string | null, metricsAsOf: string | null) => ({ lastSwapAt, metricsAsOf, generatedAt: NOW_ISO });
const pair = (m5: Wm, h1: Wm, freshness: ReturnType<typeof fresh>): DiscoveryMarketWindowMetrics => ({ windows: { m5, h1 }, freshness });
const sameBoth = (make: (start: string) => Wm, freshness: ReturnType<typeof fresh>) => pair(make(M5_ISO), make(H1_ISO), freshness);

const BORN = at("12:03:20");
const priceless = { reason: R.candlesMissing, priceChangeReason: R.candlesMissing };
const LITERAL: Record<string, DiscoveryMarketWindowMetrics> = {
  // trades 5+... h1 = 11:05 (2) + 11:30 (3) + 11:55 (1) + 12:00 (5); the 11:00 and 12:05 buckets are outside.
  OLD_TRADES: pair(
    done(M5_ISO, { priceChangePct: "25", priceBasis: "previous-close", volumeQuote: "4", volumeUsd: "4", trades: 5, buys: 3, sells: 2 }),
    done(H1_ISO, { priceChangePct: "50", priceBasis: "previous-close", volumeQuote: "8.75", volumeUsd: "8.75", trades: 11, buys: 7, sells: 4 }),
    fresh(at("12:03:10"), END_ISO),
  ),
  OLD_EMPTY: sameBoth(measuredZero, fresh(at("08:00:00", 14), END_ISO)),
  // h1 is measured from the 11:50 creation; its first candle opens at 2.00 (no earlier candle): first-open.
  YOUNG_OK: pair(
    done(M5_ISO, { priceChangePct: "25", priceBasis: "previous-close", volumeQuote: "3", volumeUsd: "3", trades: 3, buys: 2, sells: 1 }),
    done(H1_ISO, { coveredFrom: at("11:50:00"), priceChangePct: "50", priceBasis: "first-open", volumeQuote: "6", volumeUsd: "6", trades: 6, buys: 4, sells: 2 }),
    fresh(at("12:03:40"), END_ISO),
  ),
  YOUNG_M5: pair(
    done(M5_ISO, { coveredFrom: BORN, priceChangePct: "50", priceBasis: "first-open", volumeQuote: "5", volumeUsd: "5", trades: 2, buys: 2, sells: 0 }),
    done(H1_ISO, { coveredFrom: BORN, priceChangePct: "50", priceBasis: "first-open", volumeQuote: "5", volumeUsd: "5", trades: 2, buys: 2, sells: 0 }),
    fresh(at("12:04:10"), END_ISO),
  ),
  NOT_CREATED: sameBoth(unborn, fresh(null, END_ISO)),
  // The price change does not depend on volume coverage; trades and volume are null, never 0.
  LATE_DISCOVERED: pair(
    withheld(M5_ISO, "incomplete", R.beginsInside, { asOf: END_ISO, priceChangePct: "100", priceBasis: "previous-close", priceChangeReason: null }),
    withheld(H1_ISO, "incomplete", R.beginsInside, { asOf: END_ISO, priceChangeReason: R.noReference }),
    fresh(at("12:04:00"), END_ISO),
  ),
  NO_CURSOR: sameBoth((start) => withheld(start, "unavailable", R.noCursor), fresh(null, null)),
  UNOBSERVED: pair(
    withheld(M5_ISO, "unavailable", R.marketUnobserved, { priceChangePct: "25", priceBasis: "previous-close", priceChangeReason: null }),
    withheld(H1_ISO, "unavailable", R.marketUnobserved, { priceChangeReason: R.noReference }),
    fresh(null, END_ISO),
  ),
  ETH_QUOTE: pair(
    done(M5_ISO, { priceChangePct: "10", priceBasis: "previous-close", volumeQuote: "2.5", volumeUsd: null, volumeUsdReason: R.usdNotStable, reason: R.usdNotStable, trades: 2, buys: 1, sells: 1 }),
    done(H1_ISO, { priceChangePct: "37.5", priceBasis: "previous-close", volumeQuote: "123456789014.84567890123456789", volumeUsd: null, volumeUsdReason: R.usdNotStable, reason: R.usdNotStable, trades: 3, buys: 2, sells: 1 }),
    fresh(at("12:01:00"), END_ISO),
  ),
  NO_DECIMALS: sameBoth(
    (start) => done(start, { trades: 2, buys: 2, sells: 0, volumeQuote: null, volumeUsd: null, reason: R.quoteDecimalsUnknown, volumeUsdReason: R.quoteDecimalsUnknown, priceChangeReason: R.candlesMissing }),
    fresh(null, END_ISO),
  ),
  UNCERTIFIED: sameBoth((start) => withheld(start, "unavailable", R.streamUncertified), fresh(null, END_ISO)),
  BEHIND_INSIDE: sameBoth((start) => withheld(start, "incomplete", R.streamBehind, { asOf: at("12:02:00") }), fresh(null, at("12:02:00"))),
  BEHIND_BEFORE: pair(
    withheld(M5_ISO, "unavailable", R.streamBehindWindow),
    withheld(H1_ISO, "incomplete", R.streamBehind, { asOf: at("11:58:00") }),
    fresh(null, at("11:58:00")),
  ),
  SINCE_IN_HOUR: pair(
    done(M5_ISO, { trades: 1, buys: 1, sells: 0, volumeQuote: "1", volumeUsd: "1", ...priceless }),
    withheld(H1_ISO, "incomplete", R.beginsInside, { asOf: END_ISO }),
    fresh(null, END_ISO),
  ),
  AT_START: pair(
    done(M5_ISO, { trades: 1, buys: 1, sells: 0, volumeQuote: "1", volumeUsd: "1", ...priceless }),
    done(H1_ISO, { trades: 3, buys: 2, sells: 1, volumeQuote: "3", volumeUsd: "3", ...priceless }),
    fresh(null, END_ISO),
  ),
  ODD_POOL: sameBoth(measuredZero, fresh(null, END_ISO)),
  STALE: sameBoth(measuredZero, fresh(null, END_ISO)),
  FRESH_REAL: sameBoth(unborn, fresh(null, END_ISO)),
};
for (const [i, filler] of FIXTURES.filter((f) => f.key.startsWith("FILL_")).entries()) {
  const filled = (start: string) => done(start, { trades: i + 1, buys: i + 1, sells: 0, volumeQuote: String(i + 1), volumeUsd: String(i + 1), ...priceless });
  LITERAL[filler.key] = sameBoth(filled, fresh(null, END_ISO));
}
assert.deepEqual(Object.keys(LITERAL).sort(), FIXTURES.map((f) => f.key).sort(), "every fixture has a literal expectation");
for (const [name, text] of Object.entries(R)) {
  assert.equal(TERMINAL_WINDOW_REASONS[name as keyof typeof TERMINAL_WINDOW_REASONS], text, `reason text "${name}" is part of the contract`);
}

/** The same expectation computed by the pure builder from inputs written by hand (no database involved). */
function handInput(f: Fx): TerminalWindowInput {
  const cursor = CURSORS[f.venue];
  return {
    createdAtMs: ms(f.createdAt),
    lastSwapAtMs: f.lastSwapAt ? ms(f.lastSwapAt) : null,
    quote: { decimals: QUOTES[f.quote].decimals, isUsdStable: f.quote === "USDG" },
    coverage: {
      metricsSinceMs: f.metricsSince ? ms(f.metricsSince) : null,
      cursorSinceMs: cursor?.since ? ms(cursor.since) : null,
      cursorThroughMs: cursor ? ms(cursor.through) : null,
    },
    buckets: f.buckets.map(([openTime, quoteAmount, trades, buys, sells]) => ({ openTimeMs: ms(openTime), quoteAmount, trades, buys, sells })),
    candles: f.candles.filter(([interval]) => interval === "5m").map(([, openTime, open, close]) => ({ openTimeMs: ms(openTime), open, close })),
  };
}

/* ----------------------------------------------------------------------------------------- */
/* Helpers                                                                                    */
/* ----------------------------------------------------------------------------------------- */

const wire = <T>(value: T): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const asArray = (value: unknown): unknown[] => (typeof value === "string" ? JSON.parse(value) : value) as unknown[];
const toMarket = (f: Fx): TerminalWindowMarket => ({ id: f.id, quoteAssetId: f.quoteAssetId, createdAt: new RealDate(f.createdAt), lastSwapAt: f.lastSwapAt ? new RealDate(f.lastSwapAt) : null });
const prismaRunner = (client: PrismaClient): TerminalSqlRunner => (sql) => client.$queryRaw<TerminalWindowsRow[]>(sql);
const WRITE_KEYWORD = /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|CREATE|ALTER|DROP|GRANT|REVOKE|COPY|LOCK|VACUUM)\b/;

type SqlLog = { text: string; values: unknown[] };
type Ctx = {
  admin: Client;
  writer: PrismaClient;
  reader: PrismaClient;
  hostedPool: Pool;
  assets: Map<string, TerminalWindowAsset>;
  local: typeof import("@/lib/discovery/queries-local");
  hosted: typeof import("./discovery-api/queries");
  errors: string[];
};

/** One hosted request the way scripts/discovery-api/server.ts runs it: a single READ ONLY transaction. */
async function hostedRequest<T>(ctx: Ctx, run: (db: PoolClient) => Promise<T>, beforeTerminal?: (client: PoolClient) => Promise<void>) {
  const client = await ctx.hostedPool.connect();
  const log: SqlLog[] = [];
  try {
    await client.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    const db = {
      query: async (text: string, values?: unknown[]) => {
        log.push({ text, values: values ?? [] });
        if (beforeTerminal && text.includes(TERMINAL_WINDOWS_QUERY_TAG)) await beforeTerminal(client);
        return client.query(text, values as never);
      },
    } as unknown as PoolClient;
    const value = await withClock(NOW, () => run(db));
    const commit = await client.query("COMMIT");
    return { value, log, commitCommand: commit.command };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function assertStatementsReadOnly(log: SqlLog[], label: string) {
  assert.ok(log.length > 0, `${label}: statements were recorded`);
  for (const { text } of log) {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, " ").trim();
    assert.match(code, /^(SELECT|WITH)\b/, `${label}: only SELECT statements: ${code.slice(0, 80)}`);
    assert.doesNotMatch(code, WRITE_KEYWORD, `${label}: no write keyword: ${code.slice(0, 80)}`);
  }
}
const terminalStatements = (log: SqlLog[]) => log.filter((entry) => entry.text.includes(TERMINAL_WINDOWS_QUERY_TAG));
const lastIsTerminal = (log: SqlLog[]) => log[log.length - 1].text.includes(TERMINAL_WINDOWS_QUERY_TAG);

async function tableDigests(admin: Client): Promise<Map<string, string>> {
  const tables = (await admin.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")).rows;
  const digests = new Map<string, string>();
  for (const { tablename } of tables) {
    const result = await admin.query<{ digest: string; n: string }>(
      `SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS digest, count(*)::text AS n FROM "${tablename}" t`,
    );
    digests.set(tablename, `${result.rows[0].n}:${result.rows[0].digest}`);
  }
  return digests;
}

/* ----------------------------------------------------------------------------------------- */
/* Setup                                                                                      */
/* ----------------------------------------------------------------------------------------- */

function testDatabaseUrl(): URL {
  const raw = process.env.PAIRFI_TEST_DATABASE_URL;
  assert.ok(raw, "PAIRFI_TEST_DATABASE_URL is required. Run: /tmp/pairfi-layer1/lead-db.sh <new-tag> validate-layer1-metrics-db (this validator fails, it never skips)");
  const url = new URL(raw);
  assert.ok(url.protocol === "postgresql:" || url.protocol === "postgres:", "PAIRFI_TEST_DATABASE_URL must be a PostgreSQL URL");
  assert.equal(url.hostname, "127.0.0.1", "refusing to run: the test database must be on 127.0.0.1");
  assert.equal(decodeURIComponent(url.pathname), `/${DATABASE}`, `refusing to run: the test database must be ${DATABASE}`);
  assert.equal(url.search, "", "refusing to run: the test URL carries no connection options");
  return url;
}

async function migrate(admin: Client) {
  const identity = (await admin.query<{ db: string; tables: number }>(
    "SELECT current_database() AS db, (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public') AS tables",
  )).rows[0];
  assert.equal(identity.db, DATABASE, "connected to the wrong database");
  assert.equal(identity.tables, 0, "refusing to touch a database that already has tables (this validator needs a fresh, empty one)");
  // Only checked-in SQL, never Prisma's hosted build hook.
  const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.ok(migrations.length > 0);
  for (const migration of migrations) await admin.query(readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"));
}

async function seed(writer: PrismaClient) {
  const stamp = new RealDate("2026-01-01T00:00:00.000Z");
  const assets = [
    ...Object.values(QUOTES).map((q) => ({ address: q.address, decimals: q.decimals, symbol: q.symbol })),
    ...BASE_NAMES.map((name) => ({ address: BASES[name], decimals: 18, symbol: `T${name}` })),
  ];
  await writer.discoveredAsset.createMany({
    data: assets.map((a) => ({
      id: assetId(a.address), chainId: CHAIN, address: a.address, normalizedAddress: a.address.toLowerCase(), name: a.symbol, symbol: a.symbol,
      decimals: a.decimals, firstSeenBlock: 1n, firstSeenAt: stamp, source: "test", metadataStatus: "RESOLVED",
    })),
  });
  await writer.marketVenue.createMany({
    data: Object.keys(CURSORS).map((venue) => ({
      id: venue, venueId: venue, name: venue, protocol: venue === "uniswap-v4" ? "uniswap-v4" : "uniswap-v2", chainId: CHAIN, factory: "factory", version: "test", enabled: true,
    })),
  });
  await writer.discoveredMarket.createMany({
    data: FIXTURES.map((f) => ({
      id: f.id, marketKey: f.id, chainId: CHAIN, venueRowId: f.venue, venueId: f.venue, poolId: f.poolId, poolAddress: f.poolAddress,
      baseAssetId: f.baseAssetId, quoteAssetId: f.quoteAssetId, currency0: BASES[f.base], currency1: QUOTES[f.quote].address,
      createdBlock: BigInt(f.block), createdAt: new RealDate(f.createdAt), discoveredAt: new RealDate(f.createdAt),
      status: "ACTIVE", classification: "OTHER_SUPPORTED_DEX",
      metricsSince: f.metricsSince ? new RealDate(f.metricsSince) : null,
      lastSwapAt: f.lastSwapAt ? new RealDate(f.lastSwapAt) : null,
    })),
  });
  await writer.discoveryMetricCursor.createMany({
    data: Object.entries(CURSORS).flatMap(([venue, cursor]) => cursor
      ? [{ id: `${CHAIN}:${venue}`, lastBlock: 1n, since: cursor.since ? new RealDate(cursor.since) : null, through: new RealDate(cursor.through) }]
      : []),
  });
  // Rows are inserted NEWEST FIRST on purpose, so the ascending order asserted on the raw statement rows
  // below cannot come from insertion order. (The builders re-sort by open time anyway.)
  await writer.discoveryMetricBucket.createMany({
    data: FIXTURES.flatMap((f) => [...f.buckets].reverse().map(([openTime, quoteAmount, trades, buys, sells]) => ({ marketId: f.id, openTime: new RealDate(openTime), quoteAmount, trades, buys, sells }))),
  });
  await writer.discoveredCandle.createMany({
    data: FIXTURES.flatMap((f) => [...f.candles].reverse().map(([interval, openTime, open, close]) => ({
      marketId: f.id, interval, openTime: new RealDate(openTime), open, close,
      high: Number(open) >= Number(close) ? open : close, low: Number(open) >= Number(close) ? close : open,
    }))),
  });
}

/* ----------------------------------------------------------------------------------------- */
/* (a) the statement itself                                                                   */
/* ----------------------------------------------------------------------------------------- */

async function testStatementRows(ctx: Ctx) {
  // No try/catch: a SQL error must surface here verbatim instead of degrading to "readFailed".
  const ids = [fx("OLD_TRADES").id, fx("YOUNG_OK").id, fx("NO_CURSOR").id, fx("OLD_EMPTY").id];
  const sql = terminalWindowsQuery(ids, NOW);
  assert.match(sql.text, /layer1:terminal-windows/);
  const raw = await ctx.writer.$queryRaw<TerminalWindowsRow[]>(sql);
  assert.equal(raw.length, ids.length, "one row per market");
  const row = (key: string) => raw.find((r) => r.id === fx(key).id)!;
  const old = row("OLD_TRADES");
  assert.equal(Number(old.metricsSinceMs), ms(at("10:00:00", 13)));
  assert.equal(Number(old.cursorSinceMs), ms(at("00:00:00", 14)));
  assert.equal(Number(old.cursorThroughMs), ms(at("12:06:30")));
  // Buckets: [start, end) on the open time. 11:00 (before) and 12:05 (end) are NOT read; 11:05 (start) is.
  assert.deepEqual(asArray(old.buckets), [
    [ms(at("11:05:00")), "1500000", 2, 1, 1],
    [ms(at("11:30:00")), "2250000", 3, 2, 1],
    [ms(at("11:55:00")), "1000000", 1, 1, 0],
    [ms(at("12:00:00")), "4000000", 5, 3, 2],
  ]);
  // Candles: the 5m rows in [start, end) plus the ONE latest 5m candle before start (11:00), ascending.
  // Not read: the older 10:55 candle, the still-open 12:05 candle, and every 1h / 1d row.
  // `numeric(60,30)::text` keeps all 30 decimals; the builder reads them as exact decimals.
  const thirty = (value: string) => { const [whole, fraction = ""] = value.split("."); return `${whole}.${fraction.padEnd(30, "0")}`; };
  assert.deepEqual(asArray(old.candles), [
    [ms(at("11:00:00")), thirty("0.90"), thirty("1.00")],
    [ms(at("11:05:00")), thirty("1.00"), thirty("1.02")],
    [ms(at("11:30:00")), thirty("1.02"), thirty("1.10")],
    [ms(at("11:55:00")), thirty("1.10"), thirty("1.20")],
    [ms(at("12:00:00")), thirty("1.20"), thirty("1.50")],
  ]);
  // Another market's rows never leak in, and a market without rows still gets one row with empty arrays.
  assert.deepEqual(asArray(row("OLD_EMPTY").buckets), []);
  assert.deepEqual(asArray(row("OLD_EMPTY").candles).map((c) => (c as unknown[])[0]), [ms(at("08:00:00"))], "a quiet market keeps its last candle as the reference");
  assert.equal(asArray(row("YOUNG_OK").candles).length, 3);
  // A venue without a cursor row: the LEFT JOIN keeps the market, with null coverage columns (never 0).
  const none = row("NO_CURSOR");
  assert.equal(none.cursorSinceMs, null);
  assert.equal(none.cursorThroughMs, null);
  assert.equal(asArray(none.buckets).length, 1, "its buckets are still returned (the builder withholds them)");
}

/* ----------------------------------------------------------------------------------------- */
/* (b) readTerminalWindows against the literal expectations                                   */
/* ----------------------------------------------------------------------------------------- */

async function testGroupedRead(ctx: Ctx, label: string, client: PrismaClient) {
  const run = prismaRunner(client);
  const errorsBefore = ctx.errors.length;
  for (const f of FIXTURES) {
    // The literal table and the pure builder agree on hand-built inputs; the database must agree with both.
    assert.deepEqual(wire(buildDiscoveryTerminalWindows(handInput(f), NOW)), wire(LITERAL[f.key]), `${label}: literal == builder(hand input) for ${f.key}`);
  }
  // 50 ids in one statement.
  const batch = await readTerminalWindows(run, BATCH_50.map(toMarket), ctx.assets, NOW);
  assert.equal(BATCH_50.length, 50);
  assert.equal(batch.size, 50);
  for (const f of BATCH_50) assert.deepEqual(wire(batch.get(f.id)), wire(LITERAL[f.key]), `${label}: 50 at once, ${f.key}`);
  // Every market at once (a duplicate id is read once).
  const all = await readTerminalWindows(run, [...FIXTURES, FIXTURES[0]].map(toMarket), ctx.assets, NOW);
  assert.equal(all.size, FIXTURES.length);
  for (const f of FIXTURES) assert.deepEqual(wire(all.get(f.id)), wire(LITERAL[f.key]), `${label}: all at once, ${f.key}`);
  // One id at a time: the grouped statement and the single-row statement agree (no cross-market bleed).
  for (const f of FIXTURES) {
    const one = await readTerminalWindows(run, [toMarket(f)], ctx.assets, NOW);
    assert.equal(one.size, 1);
    assert.deepEqual(wire(one.get(f.id)), wire(LITERAL[f.key]), `${label}: alone, ${f.key}`);
  }
  // No market is ever reported as a failed read.
  for (const [id, result] of all) assert.notEqual(result.windows.m5.reason, R.readFailed, `${label}: ${id} was not a failed read`);
  assert.equal(ctx.errors.length, errorsBefore, `${label}: readTerminalWindows logged no failure`);
  // Unknown ids simply return no row and are reported unavailable, not as zeros.
  const ghost = await readTerminalWindows(run, [{ ...toMarket(fx("OLD_TRADES")), id: `${CHAIN}:uniswap-v2:0x${"9".repeat(40)}` }], ctx.assets, NOW);
  const ghostWindow = [...ghost.values()][0].windows.h1;
  assert.deepEqual([ghostWindow.coverage, ghostWindow.trades, ghostWindow.reason], ["unavailable", null, R.readFailed]);
  assert.equal(ctx.errors.length, errorsBefore, `${label}: a missing row is not an SQL failure`);
}

async function testSelectOnlyRole(ctx: Ctx) {
  await testGroupedRead(ctx, "SELECT-only role", ctx.reader);
  // The role really is read-only, so the reads above could not have written anything.
  await assert.rejects(ctx.reader.$executeRawUnsafe('UPDATE "DiscoveredMarket" SET "status" = \'X\''), /permission denied/);
  await assert.rejects(ctx.reader.$executeRawUnsafe('DELETE FROM "DiscoveryMetricBucket"'), /permission denied/);
  await assert.rejects(ctx.reader.$executeRawUnsafe('INSERT INTO "DiscoveryMetricCursor" (id, "lastBlock", through) VALUES (\'x\', 1, now())'), /permission denied/);
}

/* ----------------------------------------------------------------------------------------- */
/* (c) the local read path                                                                    */
/* ----------------------------------------------------------------------------------------- */

async function localAll(ctx: Ctx, params: { neu?: boolean; venue?: string }): Promise<DiscoveryMarketView[]> {
  const out: DiscoveryMarketView[] = [];
  let cursor: string | null = null;
  do {
    const page: { markets: DiscoveryMarketView[]; nextCursor: string | null } = await ctx.local.listDiscoveryMarkets({ ...params, limit: 20, cursor });
    out.push(...page.markets);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}
const idsOf = (rows: DiscoveryMarketView[]) => rows.map((row) => row.marketKey);
function assertWindows(row: DiscoveryMarketView, key: string, label: string) {
  assert.ok(row.windows, `${label}: ${key} has windows`);
  assert.ok(row.freshness, `${label}: ${key} has freshness`);
  assert.deepEqual(wire(row.windows), wire(LITERAL[key].windows), `${label}: windows ${key}`);
  assert.deepEqual(wire(row.freshness), wire(LITERAL[key].freshness), `${label}: freshness ${key}`);
}

async function testLocalReadPath(ctx: Ctx) {
  const errorsBefore = ctx.errors.length;
  await withClock(NOW, async () => {
    // ---- list: every market on every page carries windows and freshness ----
    const list = await localAll(ctx, {});
    assert.equal(list.length, FIXTURES.length);
    assert.equal(new Set(idsOf(list)).size, FIXTURES.length, "pagination returns every market exactly once");
    assert.deepEqual(idsOf(list), [...FIXTURES].sort((a, b) => b.block - a.block).map((f) => f.id), "newest block first");
    for (const f of FIXTURES) assertWindows(list.find((row) => row.marketKey === f.id)!, f.key, "local list");

    // ---- `sort=new` alone is ordering; `new=1` is the seven-day filter ----
    const filtered = await localAll(ctx, { neu: true });
    assert.deepEqual(idsOf(filtered), idsOf(list).filter((id) => id !== fx("STALE").id), "neu leaves out only the 12-day-old market");
    assert.ok(idsOf(list).includes(fx("STALE").id), "without neu nothing is filtered");
    const v4Only = await localAll(ctx, { venue: "uniswap-v4" });
    assert.ok(v4Only.length > 0 && v4Only.every((row) => row.venueId === "uniswap-v4"));
    for (const row of v4Only) assertWindows(row, FIXTURES.find((f) => f.id === row.marketKey)!.key, "local list (v4)");

    // ---- the legacy 24h fields are untouched by the new reads ----
    const trades = list.find((row) => row.marketKey === fx("OLD_TRADES").id)!;
    assert.deepEqual([trades.trades24h, trades.buys24h, trades.sells24h, trades.metricsCoverage], [110, 106, 4, "complete"]);
    assert.equal(Number(trades.volume24hQuote), 9008.75);
    assert.equal(Number(trades.volume24hUsd), 9008.75);
    const partial = list.find((row) => row.marketKey === fx("SINCE_IN_HOUR").id)!;
    assert.deepEqual([partial.trades24h, partial.metricsCoverage], [null, "incomplete"], "24h stays incomplete where its cursor begins inside the day");
    assert.equal(partial.windows!.m5.coverage, "complete", "while the 5m window of the same market is complete");

    // ---- detail: market + related markets share one grouped statement ----
    const oldDetail = await ctx.local.getDiscoveryMarket(CHAIN, "uniswap-v2", fx("OLD_TRADES").poolId);
    assert.ok(oldDetail);
    assertWindows(oldDetail.market as unknown as DiscoveryMarketView, "OLD_TRADES", "local detail");
    assert.deepEqual(idsOf(oldDetail.relatedMarkets as unknown as DiscoveryMarketView[]), [fx("OLD_EMPTY").id]);
    assertWindows(oldDetail.relatedMarkets[0] as unknown as DiscoveryMarketView, "OLD_EMPTY", "local detail (related)");
    const fillerDetail = await ctx.local.getDiscoveryMarket(CHAIN, "uniswap-v2", fx("FILL_00").poolId);
    assert.ok(fillerDetail);
    assertWindows(fillerDetail.market as unknown as DiscoveryMarketView, "FILL_00", "local detail (filler)");
    assert.equal(fillerDetail.relatedMarkets.length, 20, "a 21-market statement");
    for (const related of fillerDetail.relatedMarkets as unknown as DiscoveryMarketView[]) {
      assertWindows(related, FIXTURES.find((f) => f.id === related.marketKey)!.key, "local detail (filler related)");
    }
    assert.equal(await ctx.local.getDiscoveryMarket(CHAIN, "uniswap-v2", `0x${"8".repeat(40)}`), null);

    // ---- search: pool address (lowercase and EIP-55) and V4 PoolId ----
    const tradesPool = fx("OLD_TRADES");
    assert.notEqual(tradesPool.poolAddress, tradesPool.poolId, "the stored pool address is checksummed, the poolId lowercase");
    for (const query of [tradesPool.poolId, tradesPool.poolAddress!]) {
      const found = await ctx.local.searchDiscoveryApi(query);
      assert.deepEqual(idsOf(found.markets as unknown as DiscoveryMarketView[]), [tradesPool.id], `search ${query}`);
      assertWindows(found.markets[0] as unknown as DiscoveryMarketView, "OLD_TRADES", `search ${query}`);
    }
    const odd = fx("ODD_POOL");
    assert.notEqual(odd.poolId, odd.poolAddress!.toLowerCase(), "ODD_POOL can only be found through its poolAddress");
    for (const query of [odd.poolAddress!.toLowerCase(), odd.poolAddress!]) {
      const found = await ctx.local.searchDiscoveryApi(query);
      assert.deepEqual(idsOf(found.markets as unknown as DiscoveryMarketView[]), [odd.id], `search by poolAddress ${query}`);
      assertWindows(found.markets[0] as unknown as DiscoveryMarketView, "ODD_POOL", `search by poolAddress ${query}`);
      const listed = await ctx.local.listDiscoveryMarkets({ q: query, limit: 20 });
      assert.deepEqual(idsOf(listed.markets), [odd.id], `list q=${query}`);
      assertWindows(listed.markets[0], "ODD_POOL", `list q=${query}`);
    }
    const v4 = fx("OLD_EMPTY");
    assert.equal(v4.poolAddress, null);
    const v4Found = await ctx.local.searchDiscoveryApi(v4.poolId);
    assert.deepEqual(idsOf(v4Found.markets as unknown as DiscoveryMarketView[]), [v4.id], "search by V4 PoolId");
    assertWindows(v4Found.markets[0] as unknown as DiscoveryMarketView, "OLD_EMPTY", "search by V4 PoolId");
    assert.deepEqual(idsOf((await ctx.local.searchDiscoveryApi(v4.poolId.toUpperCase().replace("0X", "0x"))).markets as unknown as DiscoveryMarketView[]), [v4.id], "PoolId search ignores case");

    // ---- the real route handlers over the same database ----
    const marketsRoute = await import("@/app/api/discovery/markets/route");
    const detailRoute = await import("@/app/api/discovery/markets/[chainId]/[venueId]/[poolId]/route");
    const searchRoute = await import("@/app/api/discovery/search/route");
    type ListBody = { markets: DiscoveryMarketView[]; nextCursor: string | null; count: number };
    const getList = async (query: string) => {
      const response = await marketsRoute.GET(new NextRequest(`http://localhost/api/discovery/markets${query}`));
      return { status: response.status, body: (await response.json()) as ListBody };
    };
    const sortNew = await getList("?sort=new&limit=100");
    const filterNew = await getList("?new=1&limit=100");
    const both = await getList("?sort=new&new=1&limit=100");
    const plain = await getList("?limit=100");
    assert.equal(sortNew.status, 200);
    assert.equal(sortNew.body.markets.length, FIXTURES.length, "sort=new alone does NOT apply the seven-day filter");
    assert.ok(idsOf(sortNew.body.markets).includes(fx("STALE").id));
    assert.deepEqual(idsOf(sortNew.body.markets), idsOf(plain.body.markets), "sort=new is the default order");
    assert.equal(filterNew.body.markets.length, FIXTURES.length - 1, "new=1 applies it");
    assert.ok(!idsOf(filterNew.body.markets).includes(fx("STALE").id));
    assert.deepEqual(idsOf(both.body.markets), idsOf(filterNew.body.markets));
    assert.deepEqual(idsOf(filterNew.body.markets), idsOf(sortNew.body.markets).filter((id) => id !== fx("STALE").id), "same order with and without the filter");
    for (const row of sortNew.body.markets) assertWindows(row, FIXTURES.find((f) => f.id === row.marketKey)!.key, "route list (JSON)");
    assert.equal((await getList("?sort=trending")).status, 400, "other sort values are rejected");
    const detailResponse = await detailRoute.GET(new Request("http://localhost/x"), { params: Promise.resolve({ chainId: String(CHAIN), venueId: "uniswap-v4", poolId: v4.poolId }) });
    const detailBody = (await detailResponse.json()) as { market: DiscoveryMarketView; relatedMarkets: DiscoveryMarketView[] };
    assert.equal(detailResponse.status, 200);
    assertWindows(detailBody.market, "OLD_EMPTY", "route detail (JSON)");
    assert.deepEqual(idsOf(detailBody.relatedMarkets), [tradesPool.id]);
    assertWindows(detailBody.relatedMarkets[0], "OLD_TRADES", "route detail related (JSON)");
    const searchResponse = await searchRoute.GET(new NextRequest(`http://localhost/api/discovery/search?q=${tradesPool.poolAddress}`));
    const searchBody = (await searchResponse.json()) as { markets: DiscoveryMarketView[] };
    assert.deepEqual(idsOf(searchBody.markets), [tradesPool.id]);
    assertWindows(searchBody.markets[0], "OLD_TRADES", "route search (JSON)");
  });
  assert.equal(ctx.errors.length, errorsBefore, "the local read path logged no terminal-windows failure");
}

/* ----------------------------------------------------------------------------------------- */
/* (d) the hosted read path over a node-postgres handle                                       */
/* ----------------------------------------------------------------------------------------- */

async function testHostedReadPath(ctx: Ctx) {
  const errorsBefore = ctx.errors.length;
  const localList = await withClock(NOW, () => localAll(ctx, {}));
  type HostedList = { markets: DiscoveryMarketView[]; nextCursor: string | null; count: number };

  // ---- list, two pages, each in ONE read-only transaction ----
  const hostedListOf = (query: string | Record<string, string>) => (db: PoolClient) => ctx.hosted.list(db, new URLSearchParams(query)) as unknown as Promise<HostedList>;
  const pageOne = await hostedRequest(ctx, hostedListOf("limit=50"));
  assert.equal(pageOne.value.markets.length, 50);
  assert.ok(pageOne.value.nextCursor, "a second page exists");
  const pageTwo = await hostedRequest(ctx, hostedListOf({ limit: "50", cursor: pageOne.value.nextCursor! }));
  const hostedList = [...pageOne.value.markets, ...pageTwo.value.markets];
  assert.equal(pageTwo.value.nextCursor, null);
  assert.deepEqual(idsOf(hostedList), idsOf(localList), "hosted and local list the same markets in the same order");
  for (const f of FIXTURES) {
    const h = hostedList.find((row) => row.marketKey === f.id)!;
    const l = localList.find((row) => row.marketKey === f.id)!;
    assertWindows(h, f.key, "hosted list");
    assert.deepEqual(wire({ windows: h.windows, freshness: h.freshness }), wire({ windows: l.windows, freshness: l.freshness }), `hosted == local ${f.key}`);
  }
  for (const page of [pageOne, pageTwo]) {
    assert.equal(terminalStatements(page.log).length, 1, "one grouped statement per page");
    assert.ok(lastIsTerminal(page.log), "the terminal statement is the LAST statement of the transaction");
    assert.equal(page.commitCommand, "COMMIT");
    assertStatementsReadOnly(page.log, "hosted list");
  }
  assert.equal(terminalStatements(pageOne.log)[0].values.filter((v) => typeof v === "string" && v.startsWith(`${CHAIN}:`)).length, 50, "all 50 ids of the page in one statement");

  // ---- `sort=new` is only an ordering; `new=1` is the filter (PostgreSQL's now(): only the real-time market qualifies) ----
  const sortNew = await hostedRequest(ctx, hostedListOf("sort=new&limit=50"));
  assert.deepEqual(idsOf(sortNew.value.markets), idsOf(pageOne.value.markets), "sort=new does not filter or reorder");
  const filterNew = await hostedRequest(ctx, hostedListOf("new=1&limit=50"));
  assert.deepEqual(idsOf(filterNew.value.markets), [fx("FRESH_REAL").id], "new=1 keeps only markets created in the last seven days");
  assertWindows(filterNew.value.markets[0], "FRESH_REAL", "hosted new=1");
  assert.ok(lastIsTerminal(filterNew.log));
  const bothNew = await hostedRequest(ctx, hostedListOf("sort=new&new=1"));
  assert.deepEqual(idsOf(bothNew.value.markets), [fx("FRESH_REAL").id]);

  // ---- search: pool address (both spellings, ODD_POOL through poolAddress only) and V4 PoolId ----
  const tradesPool = fx("OLD_TRADES");
  const odd = fx("ODD_POOL");
  const v4 = fx("OLD_EMPTY");
  const searches: Array<[string, string, string]> = [
    [tradesPool.poolId, tradesPool.id, "OLD_TRADES"],
    [tradesPool.poolAddress!, tradesPool.id, "OLD_TRADES"],
    [odd.poolAddress!.toLowerCase(), odd.id, "ODD_POOL"],
    [odd.poolAddress!, odd.id, "ODD_POOL"],
    [v4.poolId, v4.id, "OLD_EMPTY"],
  ];
  const hostedSearch = (query: string) => (db: PoolClient) => ctx.hosted.search(db, query) as unknown as Promise<{ markets: DiscoveryMarketView[] }>;
  for (const [query, id, key] of searches) {
    const found = await hostedRequest(ctx, hostedSearch(query));
    assert.deepEqual(idsOf(found.value.markets), [id], `hosted search ${query}`);
    assertWindows(found.value.markets[0], key, `hosted search ${query}`);
    assert.equal(terminalStatements(found.log).length, 1);
    assert.ok(lastIsTerminal(found.log), "hosted search: terminal statement last");
    assertStatementsReadOnly(found.log, "hosted search");
    const local = await withClock(NOW, () => ctx.local.searchDiscoveryApi(query));
    assert.deepEqual(wire(found.value.markets[0].windows), wire((local.markets[0] as unknown as DiscoveryMarketView).windows), `hosted search == local search ${query}`);
  }
  assert.deepEqual((await hostedRequest(ctx, hostedSearch("zzzz-no-such-token"))).value.markets, []);

  // ---- detail: swaps first, then market + related windows in one statement, last ----
  type HostedDetail = { market: DiscoveryMarketView; relatedMarkets: DiscoveryMarketView[] } | null;
  for (const [id, key, related] of [[tradesPool.id, "OLD_TRADES", ["OLD_EMPTY"]], [fx("FILL_00").id, "FILL_00", null]] as const) {
    const detail = await hostedRequest(ctx, (db) => ctx.hosted.detail(db, id) as unknown as Promise<HostedDetail>);
    assert.ok(detail.value);
    assertWindows(detail.value.market, key, `hosted detail ${key}`);
    if (related) {
      assert.deepEqual(idsOf(detail.value.relatedMarkets), related.map((k) => fx(k).id));
      assert.ok(detail.value.relatedMarkets.every((m) => FIXTURES.find((f) => f.id === m.marketKey)));
    } else {
      assert.equal(detail.value.relatedMarkets.length, 20);
    }
    for (const m of detail.value.relatedMarkets) assertWindows(m, FIXTURES.find((f) => f.id === m.marketKey)!.key, `hosted detail ${key} related`);
    assert.equal(terminalStatements(detail.log).length, 1, "market and related markets share one statement");
    assert.ok(lastIsTerminal(detail.log), "hosted detail: terminal statement last (swaps are read before it)");
    assert.ok(detail.log.findIndex((entry) => entry.text.includes('FROM "DiscoveredSwap"')) < detail.log.findIndex((entry) => entry.text.includes(TERMINAL_WINDOWS_QUERY_TAG)));
    assertStatementsReadOnly(detail.log, "hosted detail");
    const local = await withClock(NOW, () => ctx.local.getDiscoveryMarket(CHAIN, FIXTURES.find((f) => f.id === id)!.venue, FIXTURES.find((f) => f.id === id)!.poolId));
    assert.deepEqual(wire({ windows: detail.value.market.windows, freshness: detail.value.market.freshness }), wire({ windows: (local!.market as unknown as DiscoveryMarketView).windows, freshness: (local!.market as unknown as DiscoveryMarketView).freshness }), `hosted detail == local detail ${key}`);
  }
  assert.equal((await hostedRequest(ctx, (db) => ctx.hosted.detail(db, `${CHAIN}:uniswap-v2:0x${"7".repeat(40)}`))).value, null);

  // ---- asset payloads never ask for windows ----
  const asset = await hostedRequest(ctx, (db) => ctx.hosted.asset(db, BASES.A) as unknown as Promise<{ markets: DiscoveryMarketView[] } | null>);
  assert.ok(asset.value && asset.value.markets.length === 2);
  assert.ok(asset.value.markets.every((m) => !("windows" in m) && !("freshness" in m)));
  assert.equal(terminalStatements(asset.log).length, 0);
  assert.equal(ctx.errors.length, errorsBefore, "no terminal-windows failure on the healthy hosted paths");

  // ---- a REAL aborted transaction: the page still answers, windows degrade, COMMIT acts as ROLLBACK ----
  const aborted = await hostedRequest(
    ctx,
    hostedListOf("limit=5"),
    async (client) => {
      // Abort the transaction exactly the way a failing statement would, right before the terminal statement.
      await client.query("SET LOCAL statement_timeout = 10");
      await assert.rejects(client.query("SELECT pg_sleep(5)"), /statement timeout/);
    },
  );
  assert.equal(aborted.value.markets.length, 5, "the list still answers");
  for (const row of aborted.value.markets) {
    assert.deepEqual([row.windows!.m5.coverage, row.windows!.h1.coverage, row.windows!.h1.reason], ["unavailable", "unavailable", R.readFailed]);
    assert.deepEqual([row.windows!.m5.trades, row.windows!.h1.volumeQuote, row.windows!.h1.coveredFrom], [null, null, null], "a failed read is never zero");
  }
  assert.equal(aborted.commitCommand, "ROLLBACK", "COMMIT of an aborted transaction acts as ROLLBACK and does not throw");
  const deliberate = ctx.errors.slice(errorsBefore);
  assert.deepEqual(deliberate, [JSON.stringify({ error: "terminal_windows_unavailable" })], "exactly one degraded read was logged, without detail");
  ctx.errors.length = errorsBefore;
}

/* ----------------------------------------------------------------------------------------- */
/* Main                                                                                       */
/* ----------------------------------------------------------------------------------------- */

async function main() {
  // The hosted service runs with TZ=UTC; node-postgres serialises Date parameters in local time.
  process.env.TZ = "UTC";
  assert.equal(new RealDate(2026, 0, 15, 12).getTime(), RealDate.UTC(2026, 0, 15, 12), "process.env.TZ=UTC did not take effect");
  const url = testDatabaseUrl();
  // No inherited deployment settings may redirect a read path to a remote API or another database.
  for (const name of [
    "VERCEL", "PAIRFI_NATIVE_API_URL", "PAIRFI_DISCOVERY_API_URL", "PAIRFI_DISCOVERY_API_TOKEN", "PAIRFI_NATIVE_ORACLE", "PAIRFI_NATIVE_DISCOVERY_LOOPBACK",
    "DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL", "DISCOVERY_DATABASE_URL", "AGENTS_DATABASE_URL",
  ]) delete process.env[name];
  // Tripwire: if the real scripts/discovery-api/db.ts were ever executed it would fail on this missing file.
  process.env.PAIRFI_API_DB_CONFIG = "/nonexistent/pairfi-layer1-metrics-db/must-not-be-read.json";

  const originalFetch = globalThis.fetch;
  let outbound = 0;
  globalThis.fetch = async () => { outbound += 1; throw new Error("Outbound requests are forbidden in local tests"); };
  const errors: string[] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.map(String).join(" ")); };

  const admin = new Client({ connectionString: url.toString() });
  const writer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 4 }) });
  let reader: PrismaClient | undefined;
  let hostedPool: Pool | undefined;
  try {
    await admin.connect();
    await migrate(admin);
    await seed(writer);
    assert.equal((await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM "DiscoveredMarket"')).rows[0].n, FIXTURES.length);

    // A SELECT-only role, created idempotently; everything below except seeding runs as this role.
    // Roles are cluster-wide, so this one has its OWN name (validate-launch-round1-integration creates and expects
    // `pairfi_reader` itself) and is dropped again in `finally`: the two validators can share one test server.
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${READER_ROLE}') THEN CREATE ROLE ${READER_ROLE} LOGIN; END IF;
    END $$`);
    await admin.query(`GRANT CONNECT ON DATABASE ${DATABASE} TO ${READER_ROLE};
      GRANT USAGE ON SCHEMA public TO ${READER_ROLE};
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${READER_ROLE};`);
    const readerUrl = new URL(url);
    readerUrl.username = READER_ROLE;
    reader = new PrismaClient({ adapter: new PrismaPg({ connectionString: readerUrl.toString(), max: 4 }) });
    // lib/db and lib/discovery/db adopt this SELECT-only client; no deployment environment is loaded.
    (globalThis as typeof globalThis & { prisma?: PrismaClient }).prisma = reader;
    setDiscoveryDatabaseForTests(reader);
    // The hosted service's pool options, as scripts/discovery-api/db.ts builds them.
    hostedPool = new Pool({
      connectionString: readerUrl.toString(), max: 1, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 1500,
      options: "-c default_transaction_read_only=on -c statement_timeout=3500 -c work_mem=1MB -c max_parallel_workers_per_gather=0 -c timezone=UTC",
    });

    // Load the hosted queries WITHOUT running scripts/discovery-api/db.ts (see the file header).
    const hostedDbPath = realpathSync(join(process.cwd(), "scripts/discovery-api/db.ts"));
    const standIn = {
      __standIn: true,
      rows: async (db: PoolClient, text: string, values: unknown[] = []) => (await db.query(text, values as never)).rows,
      sqlRows: async (db: PoolClient, sql: { text: string; values: unknown[] }) => (await db.query(sql.text, sql.values as never)).rows,
    };
    const moduleCache = (Module as unknown as { _cache: Record<string, unknown> })._cache;
    assert.equal(moduleCache[hostedDbPath], undefined, "scripts/discovery-api/db.ts must not have been loaded already");
    moduleCache[hostedDbPath] = { id: hostedDbPath, filename: hostedDbPath, loaded: true, children: [], paths: [], exports: standIn };
    const hosted = await import("./discovery-api/queries");
    assert.equal((moduleCache[hostedDbPath] as { exports: typeof standIn }).exports, standIn, "the hosted queries run on the stand-in, not on db.ts");
    const local = await import("@/lib/discovery/queries-local");

    const assets = new Map<string, TerminalWindowAsset>();
    for (const q of Object.values(QUOTES)) assets.set(assetId(q.address), { decimals: q.decimals, normalizedAddress: q.address.toLowerCase() });
    const ctx: Ctx = { admin, writer, reader, hostedPool, assets, local, hosted, errors };

    const before = await tableDigests(admin);
    await testStatementRows(ctx);
    await testGroupedRead(ctx, "writer role", writer);
    await testSelectOnlyRole(ctx);
    await testLocalReadPath(ctx);
    await testHostedReadPath(ctx);
    const after = await tableDigests(admin);
    assert.deepEqual([...after], [...before], "no table changed: every read path is read-only");
    assert.equal(outbound, 0, "no outbound request");
    assert.deepEqual(errors, [], "nothing was logged as an error");

    console.error = originalConsoleError;
    console.log(`validate-layer1-metrics-db: ok (${FIXTURES.length} markets; statement, grouped read x3 roles/paths, local list/detail/search/routes, hosted list/search/detail/abort, ${before.size} tables unchanged)`);
  } catch (error) {
    console.error = originalConsoleError;
    if (errors.length) console.error("console.error lines captured during the run:\n" + errors.join("\n"));
    throw error;
  } finally {
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    setDiscoveryDatabaseForTests(null);
    await hostedPool?.end().catch(() => undefined);
    await reader?.$disconnect().catch(() => undefined);
    await writer.$disconnect().catch(() => undefined);
    // Best effort: remove the cluster-wide role (privileges first: they live in this database).
    await admin.query(`DROP OWNED BY ${READER_ROLE}`).then(() => admin.query(`DROP ROLE IF EXISTS ${READER_ROLE}`)).catch(() => undefined);
    await admin.end().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
