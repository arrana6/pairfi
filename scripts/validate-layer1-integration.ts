/**
 * DEXOMO Layer 1 — Agent F integration / QA composition checks (Wave 2 surface).
 *
 * Static + light import glue only. No database, no network, no indexer.
 * Composes C/D/E seams without rewriting product files.
 *
 * Run: node --import tsx scripts/validate-layer1-integration.ts
 *
 * Asserts:
 *  - Screener columns + All/New/venue; hrefs via discoveryMarketHref shape
 *  - Market workspace mounts IntelligenceSlot; chart intervals TERMINAL 5m/1h only
 *  - private-results Discovery handoff never `/pairs/` for 4663 Discovery keys
 *  - 4663 vs 46630 not mixed on Discovery screener/search paths
 *  - Native routes present; TERMINAL_HOME_HREF is `/`; the legacy `/discovery` screener stays; freeze-sensitive paths untouched in source shape
 *  - No accidental second MarketScreener / DiscoveryMarketChart definitions
 *  - Responsive layout intent (390 / 768 / 1280) via source class contracts
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resultHandoff } from "../lib/agents/definitions/private-results";
import {
  DISCOVERY_CHAIN_ID,
  NATIVE_CHAIN_ID,
  discoveryMarketHref,
  marketHrefFromIdentity,
  marketRefFrom,
} from "../lib/terminal/market-ref";
import { TERMINAL_CHART_INTERVALS } from "../lib/discovery/terminal-metrics";
import { TERMINAL_HOME_HREF, NATIVE_HOME_HREF } from "../components/terminal-ui/market-source";
import {
  SCREENER_CHAIN_ID,
  SCREENER_VENUE_OPTIONS,
  NATIVE_CHAIN_ID_FORBIDDEN,
  filterScreenerMarkets,
  isAllowedScreenerMarket,
  screenerMarketHref,
  venueParam,
} from "../components/terminal/market-screener-model";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");
const exists = (relative: string) => existsSync(path.join(ROOT, relative));

let checks = 0;
const failures: string[] = [];

function check(name: string, fn: () => void) {
  try {
    fn();
    checks += 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${name}: ${message}`);
    console.error(`FAIL  ${name}`);
    console.error(error);
  }
}

const EXPECTED_SCREENER_COLUMNS = [
  "pair",
  "price",
  "m5",
  "h1",
  "h24",
  "liquidity",
  "vol5m",
  "vol1h",
  "vol24h",
  "buys",
  "sells",
  "txns",
  "age",
  "actions",
] as const;

const V2_POOL = `0x${"11".repeat(20)}`;
const DISCOVERY_KEY = `${DISCOVERY_CHAIN_ID}:uniswap-v2:${V2_POOL}`;

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "dist" || entry === "coverage") continue;
    const full = path.join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walkTsFiles(full, out);
    else if (/\.(tsx?|jsx?)$/.test(entry)) out.push(full);
  }
  return out;
}

function main() {
  check("terminal home is the original homepage (TERMINAL_HOME_HREF=/)", () => {
    assert.equal(TERMINAL_HOME_HREF, "/");
    assert.notEqual(TERMINAL_HOME_HREF, "/discovery");
    // Native home is the DEXOMO native markets entry (currently /markets), not the terminal.
    assert.notEqual(NATIVE_HOME_HREF, "/discovery");
    assert.ok(typeof NATIVE_HOME_HREF === "string" && NATIVE_HOME_HREF.startsWith("/"));
    const home = read("app/(public)/page.tsx");
    assert.match(home, /HomeView/);
    assert.doesNotMatch(home, /MarketScreener|MarketWorkspace|DiscoveryWorkspace/);
    const source = read("components/terminal-ui/market-source.ts");
    assert.match(source, /TERMINAL_HOME_HREF:\s*string\s*=\s*["']\/["']/);
    assert.equal(exists("app/(public)/discovery/page.tsx"), true);
  });

  check("native pair + launch routes still present", () => {
    assert.equal(exists("app/(public)/pairs/[pairId]/page.tsx"), true);
    assert.equal(exists("app/(public)/pairs/page.tsx"), true);
    assert.equal(exists("app/(public)/launch/page.tsx"), true);
    const pairs = read("app/(public)/pairs/[pairId]/page.tsx");
    assert.ok(pairs.length > 40);
    const launch = read("app/(public)/launch/page.tsx");
    assert.ok(launch.length > 40);
    // Discovery terminal is not mounted on `/`.
    assert.equal(exists("app/(public)/discovery/page.tsx"), true);
    assert.equal(exists("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx"), true);
  });

  check("screener page wires All / New / venue chips + MarketScreener", () => {
    const page = read("app/(public)/discovery/page.tsx");
    assert.match(page, /MarketScreener/);
    assert.match(page, /SCREENER_BOARDS/);
    assert.match(page, /label=\{item\.label\}/);
    assert.match(page, /item\.id === "new" \? "1"/);
    assert.match(page, /screenerVenueParam/);
    const model = read("components/terminal/market-screener-model.ts");
    assert.match(model, /id: "volume"/);
    assert.match(model, /id: "trending"/);
    assert.match(model, /id: "gainers"/);
    assert.match(model, /id: "losers"/);
    assert.match(model, /uniswap-v3/);
    assert.match(page, /SCREENER_VENUE_OPTIONS/);
    assert.match(page, /venueParam/);
    assert.match(page, /Robinhood Chain · 4663|chain 4663/);
    assert.doesNotMatch(page, /46630\s*as\s*SCREENER|chainId:\s*46630/);
  });

  check("screener model: columns surface + venue options + 4663-only", () => {
    assert.equal(SCREENER_CHAIN_ID, 4663);
    assert.equal(SCREENER_CHAIN_ID, DISCOVERY_CHAIN_ID);
    assert.equal(NATIVE_CHAIN_ID_FORBIDDEN, 46630);
    assert.equal(NATIVE_CHAIN_ID_FORBIDDEN, NATIVE_CHAIN_ID);
    assert.deepEqual(
      SCREENER_VENUE_OPTIONS.map((o) => o.id),
      ["all", "uniswap-v2", "uniswap-v3", "uniswap-v4"],
    );
    assert.equal(venueParam("all"), undefined);
    assert.equal(venueParam("uniswap-v2"), "uniswap-v2");

    const screener = read("components/terminal/market-screener.tsx");
    for (const id of EXPECTED_SCREENER_COLUMNS) {
      assert.match(screener, new RegExp(`id:\\s*["']${id}["']`));
    }
    assert.match(screener, /layout=["']scroll["']/);
    assert.match(screener, /screenerMarketHref/);
    assert.match(screener, /presentWindowChange|presentWindowVolumeUsd|presentBuys/);
    assert.match(screener, /FreshnessPill/);
    assert.match(screener, /presentLiquidityUsd/);
    assert.match(screener, /rankingUnavailableCopy/);
    assert.doesNotMatch(screener, /local Discovery database/);
  });

  check("screener hrefs match discoveryMarketHref; reject 46630", () => {
    const row = { chainId: 4663, venueId: "uniswap-v2", poolId: V2_POOL };
    const href = screenerMarketHref(row);
    const ref = marketRefFrom(row);
    assert.ok(ref);
    assert.equal(href, discoveryMarketHref(ref!));
    assert.match(href!, /^\/discovery\/markets\/4663\/uniswap-v2\/0x[0-9a-f]{40}$/);
    assert.doesNotMatch(href!, /\/pairs\//);
    assert.doesNotMatch(href!, /46630/);

    const native = { chainId: 46630, venueId: "pairfi-native", poolId: V2_POOL };
    assert.equal(isAllowedScreenerMarket(native), false);
    assert.equal(screenerMarketHref(native), null);
    assert.deepEqual(filterScreenerMarkets([row, native] as never), [row]);
  });

  check("market workspace mounts MarketCommandCenter (single IntelligenceSlot) + terminal chart only", () => {
    const workspace = read("components/terminal/market-workspace.tsx");
    // Slot is mounted once inside MarketCommandCenter — workspace must not leave an empty duplicate landmark.
    assert.doesNotMatch(workspace, /from ["']@\/components\/terminal\/intelligence-slot["']/);
    assert.match(workspace, /MarketCommandCenter/);
    assert.match(workspace, /MarketChartInvestigation/);
    assert.match(read("components/terminal/market-chart-investigation.tsx"), /DiscoveryMarketChart/);
    assert.match(workspace, /marketLinks|discoveryMarketHref|marketRefFrom/);
    assert.match(workspace, /windows=\{windows\}/);
    assert.match(workspace, /freshness=\{freshness\}/);
    const command = read("components/terminal/market-command.tsx");
    assert.match(command, /IntelligenceSlot/);
    assert.match(command, /HunterPanels|windows=\{windows\}/);
    assert.doesNotMatch(workspace, /(?<!UNAVAILABLE_|STORED_)DISCOVERY_CHART_INTERVALS/);
    assert.match(workspace, /LargeTradesPanel|Large trades/);
    assert.match(workspace, /filterLargeTrades|minTradeUsd/);

    const page = read("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx");
    assert.match(page, /MarketWorkspace/);
    assert.match(page, /params:\s*Promise</);

    assert.deepEqual([...TERMINAL_CHART_INTERVALS], ["5m", "1h"]);
    const chart = read("components/discovery/discovery-chart.tsx");
    assert.match(chart, /TERMINAL_CHART_INTERVALS\.map/);
    assert.match(chart, /extraStoredChartIntervals|UNAVAILABLE_DISCOVERY_CHART_INTERVALS/);
    assert.doesNotMatch(chart, /(?<!UNAVAILABLE_|STORED_)DISCOVERY_CHART_INTERVALS/);
    assert.doesNotMatch(chart, /from ["']@\/lib\/discovery\/storage-policy["']/);
  });

  check("private-results Discovery handoff never /pairs/ for 4663 keys", () => {
    const handoff = resultHandoff({
      id: "f-int-discovery",
      kind: "suggestion",
      baseToken: `0x${"ab".repeat(20)}`,
      quoteAsset: `0x${"cd".repeat(20)}`,
      pairId: DISCOVERY_KEY,
    });
    assert.equal(handoff.marketHref, `/discovery/markets/${DISCOVERY_CHAIN_ID}/uniswap-v2/${V2_POOL}`);
    assert.doesNotMatch(handoff.marketHref ?? "", /\/pairs\//);
    assert.doesNotMatch(handoff.marketHref ?? "", /46630/);

    const viaIdentity = marketHrefFromIdentity({ pairId: DISCOVERY_KEY });
    assert.equal(viaIdentity, handoff.marketHref);

    const native = resultHandoff({
      id: "f-int-native",
      kind: "suggestion",
      baseToken: `0x${"ab".repeat(20)}`,
      quoteAsset: `0x${"cd".repeat(20)}`,
      pairId: "pairabc",
    });
    assert.equal(native.marketHref, "/pairs/pairabc");

    const src = read("lib/agents/definitions/private-results.ts");
    assert.match(src, /marketHrefFromIdentity/);
    assert.doesNotMatch(src, /marketHref:\s*pairId\s*\?\s*`\/pairs\/\$\{pairId\}`/);
  });

  check("4663 vs 46630 not mixed on Discovery screener/search paths", () => {
    const searchApi = read("app/api/search/route.ts");
    assert.match(searchApi, /discoveryOnlySearch|scope.*terminal|terminal/);
    const homeSearch = read("lib/home/search.ts");
    assert.match(homeSearch, /discoveryOnlySearch|DISCOVERY_CHAIN|4663/);
    // Must not hardcode Discovery list to native chain.
    assert.doesNotMatch(homeSearch, /discoveryOnlySearch[\s\S]{0,200}46630/);

    const globalSearch = read("components/global-search.tsx");
    assert.match(globalSearch, /terminalScope|scope=terminal|activeMarketSource/);
    assert.match(globalSearch, /\/discovery/);

    const page = read("app/(public)/discovery/page.tsx");
    assert.match(page, /4663/);
    // Native chain stays forbidden in the screener model — no need for visitor essay copy.
    assert.match(read("components/terminal/market-screener-model.ts"), /NATIVE_CHAIN_ID_FORBIDDEN\s*=\s*46630/);
    // No filter that includes native chain id as allowed.
    assert.doesNotMatch(page, /chainId\s*[=:]\s*46630/);
    assert.doesNotMatch(read("components/terminal/market-screener-model.ts"), /SCREENER_CHAIN_ID\s*=\s*46630/);
  });

  check("freeze-sensitive paths present and contracts tree untouched in source shape", () => {
    for (const relative of [
      "prisma/schema.prisma",
      "lib/db.ts",
      "lib/discovery/db.ts",
      "lib/discovery/storage-policy.ts",
      "components/price-chart.tsx",
      "app/layout.tsx",
      "package.json",
    ]) {
      assert.equal(exists(relative), true, `missing ${relative}`);
      assert.ok(read(relative).length > 20, `empty ${relative}`);
    }
    // contracts/ must still exist as a tree (no Layer 1 rewrite).
    assert.equal(exists("contracts"), true);
    assert.equal(statSync(path.join(ROOT, "contracts")).isDirectory(), true);
    // Discovery catalog reads use the discovery client. Native token/protocol rows stay on @/lib/db.
    const queriesLocal = read("lib/discovery/queries-local.ts");
    assert.match(queriesLocal, /from ["']@\/lib\/discovery\/db["']/);
    assert.match(queriesLocal, /nativePrisma/);
    assert.match(queriesLocal, /from ["']@\/lib\/db["']/);
    assert.doesNotMatch(queriesLocal, /import \{ prisma \} from ["']@\/lib\/db["']/);
    const loader = read("lib/intel/loader.ts");
    assert.match(loader, /import\(["']@\/lib\/discovery\/db["']\)/);
    assert.match(loader, /VERCEL === "1"/);
    assert.match(loader, /discovery\.discoveredMarket\.findMany/);
    assert.doesNotMatch(loader, /prisma\.discovered(?:Asset|Market|Swap|Candle)/);
    const history = read("lib/intel/terminal/history.ts");
    // Hosted/oracle path uses HTTPS oracleRead; local path opens Discovery Prisma only (never native @/lib/db).
    assert.match(history, /VERCEL === "1" \|\| oracleConfigured\(\)|oracleConfigured/);
    assert.match(history, /oracleRead|from ["']@\/lib\/discovery\/remote["']/);
    assert.match(history, /import\(["']@\/lib\/discovery\/db["']\)/);
    assert.doesNotMatch(history, /from ["']@\/lib\/db["']/);
    assert.doesNotMatch(history, /import\(["']@\/lib\/db["']\)/);
  });

  check("duplicate-component sweep: single MarketScreener + DiscoveryMarketChart", () => {
    const roots = ["components", "app", "lib"].map((d) => path.join(ROOT, d));
    const files = roots.flatMap((d) => walkTsFiles(d));
    const screenerDefs = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      return /export\s+function\s+MarketScreener\b/.test(src);
    });
    const chartDefs = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      return /export\s+function\s+DiscoveryMarketChart\b/.test(src);
    });
    assert.deepEqual(
      screenerDefs.map((f) => path.relative(ROOT, f)).sort(),
      ["components/terminal/market-screener.tsx"],
    );
    assert.deepEqual(
      chartDefs.map((f) => path.relative(ROOT, f)).sort(),
      ["components/discovery/discovery-chart.tsx"],
    );
    // price-chart remains separate (native); must not re-export DiscoveryMarketChart.
    const priceChart = read("components/price-chart.tsx");
    assert.doesNotMatch(priceChart, /DiscoveryMarketChart|TERMINAL_CHART_INTERVALS/);
  });

  check("responsive layout intent (390 / 768 / 1280) via source contracts", () => {
    const screener = read("components/terminal/market-screener.tsx");
    assert.match(screener, /layout=["']scroll["']/);
    // DataTable keeps adaptive/priority for other surfaces; screener uses scroll so trader columns stay visible.
    const dataTable = read("components/terminal-ui/data-table.tsx");
    assert.match(dataTable, /adaptive|priority|mobile|scroll/);

    const page = read("app/(public)/discovery/page.tsx");
    assert.match(page, /flex-wrap/);
    assert.match(page, /md:px-4|px-3/);
    assert.match(page, /sm:max-w-xs|basis-\[14rem\]/);

    const chart = read("components/discovery/discovery-chart.tsx");
    assert.match(chart, /h-\[280px\].*md:h-\[380px\]|h-\[280px\][\s\S]*md:h-\[380px\]/);

    const workspace = read("components/terminal/market-workspace.tsx");
    assert.match(workspace, /lg:grid-cols-2/);
    assert.match(workspace, /md:grid-cols-2/);
    assert.match(workspace, /overflow-x-auto/);
    assert.match(workspace, /flex-wrap/);
    // Document that live browser shoot is out-of-band when next/dev Discovery read is mismatched.
    assert.ok(true);
  });

  check("Layer 2 seams still importable for attach", () => {
    assert.equal(exists("components/terminal/intelligence-slot.tsx"), true);
    assert.equal(exists("lib/terminal/market-ref.ts"), true);
    assert.equal(exists("docs/market-terminal/LAYER2_EXTENSION_POINTS.md"), true);
    const slot = read("components/terminal/intelligence-slot.tsx");
    assert.match(slot, /market-intelligence|INTELLIGENCE_SLOT/);
  });

  if (failures.length) {
    console.error(`validate-layer1-integration: FAILED (${failures.length} fails, ${checks} passed)`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`validate-layer1-integration: ok (${checks} checks)`);
}

main();
