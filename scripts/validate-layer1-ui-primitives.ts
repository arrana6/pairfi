/**
 * PairFi Layer 1 UI primitives (components/terminal-ui), the revised site header and footer, and the additive
 * design tokens in app/globals.css.
 *
 * Server render only (react-dom/server): no browser, no network, no database, no wallet. Pure fixtures live inline.
 * Run: node --import tsx scripts/validate-layer1-ui-primitives.ts
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChangeCell,
  DataTable,
  EmptyState,
  FreshnessPill,
  IndexingState,
  LoadingRows,
  MARKET_SOURCES,
  MarketSourceSwitch,
  MetricValue,
  NATIVE_CHAIN_ID,
  NATIVE_HOME_HREF,
  PairGlyph,
  PanelHeader,
  Section,
  StatStrip,
  TERMINAL_CHAIN_ID,
  TERMINAL_HOME_HREF,
  TerminalSurface,
  TokenIcon,
  UnavailableState,
  UnavailableValue,
  activeMarketSource,
  ariaSortFor,
  columnFlexValue,
  flashDirection,
  formatAge,
  formatChange,
  freshnessFromAge,
  isUnavailable,
  marketSourceFor,
  nextSort,
  resolveMobileRoles,
  resolvePriority,
  resolveRowHeaderId,
  sanitizeCssLength,
  type DataTableColumn,
  type DataTableProps,
} from "../components/terminal-ui";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

let checks = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    checks += 1;
  } catch (error) {
    console.error(`FAIL  ${name}`);
    throw error;
  }
}

const render = (node: ReactElement) => renderToStaticMarkup(node);
const textOf = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;
const openingTags = (html: string, role: string) => html.match(new RegExp(`<div role="${role}"[^>]*>`, "g")) ?? [];
const BAD_TEXT = /\b(NaN|undefined|null|Infinity)\b/;
const BAD_ATTR = /="(undefined|null|NaN|Infinity)"/;
function assertClean(html: string, label: string) {
  assert.doesNotMatch(textOf(html), BAD_TEXT, `${label}: rendered text contains NaN/undefined/null`);
  assert.doesNotMatch(html, BAD_ATTR, `${label}: attribute contains NaN/undefined/null`);
}

// ---------------------------------------------------------------------------------------------------------------
// market-source: the route families the selector is driven by
// ---------------------------------------------------------------------------------------------------------------
check("marketSourceFor: terminal routes", () => {
  for (const p of ["/", "/discovery", "/discovery/", "/discovery?x=1", "/discovery#top", "/discovery/markets", "/discovery/markets/4663/uniswap-v3/0xabc"]) {
    assert.equal(marketSourceFor(p), "terminal", p);
  }
  assert.equal(marketSourceFor(null), "terminal", "no pathname (outside the app router) is treated as /");
  assert.equal(marketSourceFor(undefined), "terminal");
  assert.equal(marketSourceFor(""), "terminal");
});

check("marketSourceFor: every native route family", () => {
  for (const p of [
    "/markets", "/markets/", "/markets/abc", "/launch", "/launch/new", "/pairs", "/pairs/p1", "/tokens", "/tokens/0xabc",
    "/portfolio", "/portfolio/history", "/agents", "/agents/ask", "/docs", "/docs#risks", "/creator", "/creator/abc",
    "/admin", "/transactions", "/anything-else",
  ]) {
    assert.equal(marketSourceFor(p), "native", p);
  }
  assert.equal(marketSourceFor("/discoveryfoo"), "native", "prefix lookalikes are not terminal routes");
  assert.equal(marketSourceFor("/discovery-old"), "native");
});

check("activeMarketSource follows marketSourceFor, except '/' until the terminal owns it", () => {
  for (const p of ["/discovery", "/discovery/markets/4663/v/p"]) assert.equal(activeMarketSource(p), "terminal", p);
  for (const p of ["/markets", "/launch", "/pairs/x", "/tokens/y", "/portfolio", "/agents", "/docs"]) assert.equal(activeMarketSource(p), "native", p);
  assert.equal(activeMarketSource("/"), TERMINAL_HOME_HREF === "/" ? "terminal" : "native");
  assert.equal(activeMarketSource(null), TERMINAL_HOME_HREF === "/" ? "terminal" : "native");
});

check("market sources: two chains, hrefs from one module, no trading verbs", () => {
  assert.equal(TERMINAL_CHAIN_ID, 4663);
  assert.equal(NATIVE_CHAIN_ID, 46630);
  assert.ok(TERMINAL_HOME_HREF === "/" || TERMINAL_HOME_HREF === "/discovery", `unexpected terminal home ${TERMINAL_HOME_HREF}`);
  assert.equal(NATIVE_HOME_HREF, "/markets");
  assert.deepEqual(MARKET_SOURCES.map((s) => s.id), ["terminal", "native"]);
  assert.deepEqual(MARKET_SOURCES.map((s) => s.chainId), [4663, 46630]);
  assert.deepEqual(MARKET_SOURCES.map((s) => s.href), [TERMINAL_HOME_HREF, NATIVE_HOME_HREF]);
  for (const source of MARKET_SOURCES) assert.doesNotMatch(source.description, /\b(trade|trading|buy|sell|swap|launch)\b/i, source.id);
  assert.equal(new Set(MARKET_SOURCES.map((s) => s.chainId)).size, 2);
});

check("MarketSourceSwitch renders two plain links, marks the active one, never mixes chains", () => {
  for (const active of ["terminal", "native"] as const) {
    const html = render(h(MarketSourceSwitch, { active }));
    assert.match(html, /<nav aria-label="Market source"/);
    assert.equal(count(html, /<a /g), 2);
    assert.ok(html.includes(`href="${TERMINAL_HOME_HREF}"`) && html.includes(`href="${NATIVE_HOME_HREF}"`));
    assert.equal(count(html, /aria-current="true"/g), 1, "exactly one active segment");
    const activeTag = html.match(/<a [^>]*aria-current="true"[^>]*>/)?.[0] ?? "";
    assert.ok(activeTag.includes(`data-source="${active}"`), `the ${active} segment is the active one`);
    assert.match(html, /4663/);
    assert.match(html, /46630/);
    assert.doesNotMatch(html, /wallet|connect|switch chain|wagmi/i);
    assertClean(html, `switch ${active}`);
  }
  const stacked = render(h(MarketSourceSwitch, { active: "native", variant: "stacked" }));
  for (const source of MARKET_SOURCES) assert.ok(stacked.includes(source.description), `stacked shows "${source.description}"`);
  const compact = render(h(MarketSourceSwitch, { active: "terminal", chainIds: "wide" }));
  assert.match(compact, /data-chain-ids="wide"/);
  const bare = render(h(MarketSourceSwitch, {}));
  assert.equal(count(bare, /aria-current="true"/g), 1, "derives an active source from the (missing) pathname");
});

// ---------------------------------------------------------------------------------------------------------------
// values: unavailable is never zero
// ---------------------------------------------------------------------------------------------------------------
check("isUnavailable: missing values are unavailable, measured zeros are not", () => {
  for (const v of [null, undefined, Number.NaN, Infinity, -Infinity, "", "  ", "—", "-", "NaN", "null", "undefined", "Infinity", true, false]) {
    assert.equal(isUnavailable(v), true, `${String(v)} should be unavailable`);
  }
  for (const v of [0, "0", "0.00", "$0", 12, "12.5", -3, 0n]) assert.equal(isUnavailable(v), false, `${String(v)} is a real value`);
});

check("formatChange: sign, direction, zero and ranges", () => {
  for (const v of [null, undefined, Number.NaN, Infinity, "", "abc", "NaN", "12.5%"]) assert.equal(formatChange(v as never), null, String(v));
  assert.deepEqual(formatChange(0), { text: "0.00%", direction: "flat" });
  assert.deepEqual(formatChange("0"), { text: "0.00%", direction: "flat" });
  assert.deepEqual(formatChange("-0"), { text: "0.00%", direction: "flat" });
  assert.deepEqual(formatChange(0.004), { text: "0.00%", direction: "flat" }, "rounds to zero at the shown precision");
  assert.deepEqual(formatChange(-0.004), { text: "0.00%", direction: "flat" });
  assert.deepEqual(formatChange(12.5), { text: "+12.50%", direction: "up" });
  assert.deepEqual(formatChange(-5.2), { text: "-5.20%", direction: "down" });
  assert.deepEqual(formatChange("0.01"), { text: "+0.01%", direction: "up" });
  assert.deepEqual(formatChange(12.5, 0), { text: "+13%", direction: "up" });
  assert.deepEqual(formatChange(1234.4), { text: "+1,234%", direction: "up" });
  assert.deepEqual(formatChange(-1234.4), { text: "-1,234%", direction: "down" });
  assert.deepEqual(formatChange(2_500_000), { text: "+2.50M%", direction: "up" });
  assert.deepEqual(formatChange(4_500_000_000), { text: "+4.50B%", direction: "up" });
  assert.deepEqual(formatChange(1e15), { text: ">999T%", direction: "up" });
  assert.deepEqual(formatChange(-1e15), { text: "<-999T%", direction: "down" });
});

check("flashDirection: only real changes between two real values", () => {
  assert.equal(flashDirection(1, 2), "up");
  assert.equal(flashDirection("2", "1.5"), "down");
  assert.equal(flashDirection(1, 1), null);
  assert.equal(flashDirection(null, 1), null);
  assert.equal(flashDirection(1, undefined), null);
  assert.equal(flashDirection(Number.NaN, 1), null);
});

// ---------------------------------------------------------------------------------------------------------------
// ChangeCell, UnavailableValue, MetricValue, StatStrip
// ---------------------------------------------------------------------------------------------------------------
check("ChangeCell: null / undefined / NaN are an unavailable dash, never 0", () => {
  for (const value of [null, undefined, Number.NaN, Infinity, "", "NaN"]) {
    const html = render(h(ChangeCell, { value: value as never, reason: "Needs 24h of history" }));
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="unavailable"/);
    assert.match(html, /data-reason="Needs 24h of history"/);
    assert.match(html, /data-unavailable/);
    assert.equal(textOf(html).replace("Needs 24h of history", "").trim(), "—", `${String(value)} renders only a dash`);
    assert.doesNotMatch(html, /0\.00|0%|data-direction/);
    assertClean(html, `ChangeCell ${String(value)}`);
  }
  const noReason = render(h(ChangeCell, { value: null }));
  assert.match(noReason, /data-reason="[^"]+"/, "a default reason is always present");
});

check("ChangeCell: zero is flat 0.00%, positive is up with sign and arrow, negative is down", () => {
  const zero = render(h(ChangeCell, { value: 0 }));
  assert.equal(textOf(zero), "0.00%");
  assert.match(zero, /data-direction="flat"/);
  assert.match(zero, /text-pf-flat/);
  assert.doesNotMatch(zero, /aria-label="unavailable"|<svg/);

  const up = render(h(ChangeCell, { value: 12.5 }));
  assert.equal(textOf(up), "+12.50%");
  assert.match(up, /data-direction="up"/);
  assert.match(up, /text-pf-up/);
  assert.match(up, /<svg[^>]*aria-hidden="true"/);
  assert.match(up, /d="M4 1 7.5 7h-7z"/);

  const down = render(h(ChangeCell, { value: "-5.2" }));
  assert.equal(textOf(down), "-5.20%");
  assert.match(down, /data-direction="down"/);
  assert.match(down, /text-pf-down/);
  assert.match(down, /d="M4 7 \.5 1h7z"/);

  const flash = render(h(ChangeCell, { value: 1, flash: "up", flashKey: 3 }));
  assert.match(flash, /data-flash="up"/);
  assert.doesNotMatch(render(h(ChangeCell, { value: 1 })), /data-flash/);
});

check("UnavailableValue: accessible name, description and optional focus", () => {
  const html = render(h(UnavailableValue, { reason: "No recent trade" }));
  const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
  assert.ok(describedBy, "aria-describedby present");
  assert.match(html, new RegExp(`<span id="${describedBy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" hidden="">No recent trade</span>`));
  assert.doesNotMatch(html, /tabindex/i);
  assert.match(render(h(UnavailableValue, { focusable: true })), /tabindex="0"/);
  assert.match(render(h(UnavailableValue, { reason: "   " })), /data-reason="[^"]+"/, "blank reason falls back to a default");
});

check("MetricValue: formatted values render, missing values are a dash, a measured zero is a zero", () => {
  assert.equal(textOf(render(h(MetricValue, { value: "$1.2M" }))), "$1.2M");
  assert.equal(textOf(render(h(MetricValue, { value: 0 }))), "0");
  assert.equal(textOf(render(h(MetricValue, { value: "0" }))), "0");
  assert.equal(textOf(render(h(MetricValue, { value: "$0" }))), "$0");
  assert.equal(textOf(render(h(MetricValue, { value: 12, prefix: "$", suffix: "K" }))), "$12K");
  for (const value of [null, undefined, Number.NaN, "NaN", "", "—", "undefined", false]) {
    const html = render(h(MetricValue, { value: value as never, reason: "Not indexed yet" }));
    assert.match(html, /aria-label="unavailable"/, String(value));
    assert.match(html, /data-reason="Not indexed yet"/);
    assertClean(html, `MetricValue ${String(value)}`);
  }
  assert.match(render(h(MetricValue, { value: "1", tone: "up", size: "xl" })), /text-pf-up/);
  assert.match(render(h(MetricValue, { value: "1", size: "xl" })), /pf-t-xl/);
});

check("StatStrip: dl structure, labels, sub-labels and unavailable-aware values", () => {
  const html = render(
    h(StatStrip, {
      label: "Market stats",
      items: [
        { id: "liq", label: "Liquidity", value: "$340K", sub: "USD, indexed pools" },
        { id: "vol", label: "24h volume", value: null, reason: "Needs 24h of history" },
        { id: "chg", label: "24h change", value: "x", sub: h(ChangeCell, { value: 0 }) },
        { id: "zero", label: "Trades", value: 0 },
        { id: "nan", label: "FDV", value: Number.NaN },
      ],
    }),
  );
  assert.match(html, /role="group" aria-label="Market stats"/);
  assert.match(html, /<dl /);
  assert.equal(count(html, /<dt /g), 5);
  assert.equal(count(html, /class="pf-stat-value"/g), 5);
  for (const label of ["Liquidity", "24h volume", "24h change", "Trades", "FDV"]) assert.ok(html.includes(label), label);
  assert.equal(count(html, /aria-label="unavailable"/g), 2, "null and NaN are unavailable");
  assert.ok(html.includes("USD, indexed pools"));
  assert.ok(html.includes(">0.00%<"), "a sub-label can be a ChangeCell");
  assert.match(html, /--pf-stat-cols:5/);
  assert.match(html, /--pf-stat-cols-md:3/);
  assert.match(html, /--pf-stat-cols-sm:2/);
  assert.match(html, /data-first="sm md lg"/, "the first item starts a row at every breakpoint");
  assert.doesNotMatch(render(h(StatStrip, { items: [{ label: "A", value: "1" }] })), /role="group"/);
  assertClean(html, "StatStrip");
  assertClean(render(h(StatStrip, { items: [] })), "empty StatStrip");
});

// ---------------------------------------------------------------------------------------------------------------
// FreshnessPill
// ---------------------------------------------------------------------------------------------------------------
check("formatAge and freshnessFromAge never invent a value", () => {
  assert.equal(formatAge(0), "0s");
  assert.equal(formatAge(12.9), "12s");
  assert.equal(formatAge(59), "59s");
  assert.equal(formatAge(60), "1m");
  assert.equal(formatAge(3599), "59m");
  assert.equal(formatAge(3600), "1h");
  assert.equal(formatAge(86_400), "1d");
  for (const v of [null, undefined, -1, Number.NaN, Infinity]) assert.equal(formatAge(v as never), null, String(v));
  assert.equal(freshnessFromAge(5, 60), "fresh");
  assert.equal(freshnessFromAge(60, 60), "fresh");
  assert.equal(freshnessFromAge(61, 60), "stale");
  for (const v of [null, undefined, -1, Number.NaN]) assert.equal(freshnessFromAge(v as never, 60), "unknown", String(v));
  assert.equal(freshnessFromAge(5, Number.NaN), "unknown");
});

check("FreshnessPill: fresh, stale, unknown and coverage variants", () => {
  const fresh = render(h(FreshnessPill, { status: "fresh", ageSeconds: 12 }));
  assert.match(fresh, /data-freshness="fresh"/);
  assert.ok(fresh.includes("Fresh") && fresh.includes("12s"));
  assert.match(fresh, /title="Data is 12s old\./);

  const stale = render(h(FreshnessPill, { status: "stale", ageSeconds: 360 }));
  assert.match(stale, /data-freshness="stale"/);
  assert.ok(stale.includes("Stale") && stale.includes("6m"));
  assert.match(stale, /bg-pf-warn/);

  const unknown = render(h(FreshnessPill, { status: "unknown", ageSeconds: 5 }));
  assert.match(unknown, /data-freshness="unknown"/);
  assert.ok(unknown.includes("Freshness unknown"));
  assert.doesNotMatch(textOf(unknown), /\b5s\b|0s/, "an unknown freshness never shows an age");

  assert.doesNotMatch(textOf(render(h(FreshnessPill, { status: "fresh", ageSeconds: Number.NaN }))), /NaN|\bs\b/);
  assert.equal(textOf(render(h(FreshnessPill, { status: "fresh" }))), "Fresh");

  const coverage: Array<[Parameters<typeof FreshnessPill>[0]["coverage"], string]> = [
    ["complete", "Complete in scope"],
    ["partial", "Partial coverage"],
    ["unavailable", "Coverage unavailable"],
    ["unknown", "Coverage unknown"],
  ];
  for (const [note, label] of coverage) {
    const html = render(h(FreshnessPill, { status: "fresh", ageSeconds: 1, coverage: note }));
    assert.ok(html.includes(label), label);
    assert.match(html, new RegExp(`data-coverage="${note}"`));
    assertClean(html, `FreshnessPill ${note}`);
  }
  const complete = render(h(FreshnessPill, { status: "fresh", coverage: "complete" }));
  assert.match(complete, /not a claim of full-chain coverage/, "'complete' is always scoped to what PairFi indexed");
  assert.doesNotMatch(textOf(render(h(FreshnessPill, { status: "fresh" }))), /coverage/i, "no coverage segment unless asked");
  assert.equal(textOf(render(h(FreshnessPill, { status: "stale", label: "Delayed" }))), "Delayed");
  const custom = render(h(FreshnessPill, { status: "unknown", coverage: "unavailable", label: "Not ranked", detail: "Missing volume is not zero." }));
  assert.match(custom, /title="Missing volume is not zero\."/);
  assert.match(custom, /Not ranked/);
  assert.match(custom, /data-coverage="unavailable"/);
  assert.doesNotMatch(textOf(custom), /\d/);
});

// ---------------------------------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------------------------------
const FULL_COVERAGE_CLAIM = /entire chain|whole chain|every (pool|market|token)|all (pools|markets|tokens)|fully indexed|100%|complete coverage|full[- ]chain coverage of/i;
const BLAMES_DATABASE = /database|postgres|prisma|localhost|local db|local indexer|your setup/i;

check("EmptyState, IndexingState, UnavailableState and LoadingRows: roles and honest copy", () => {
  const empty = render(h(EmptyState, { title: "No pools match these filters", description: "Clear a filter to see more.", action: h("a", { href: "/discovery" }, "Clear filters") }));
  assert.match(empty, /role="status"/);
  assert.ok(empty.includes("No pools match these filters") && empty.includes("Clear filters"));

  const indexing = render(h(IndexingState, {}));
  assert.match(indexing, /role="status"/);
  assert.ok(textOf(indexing).startsWith("PairFi is still indexing"), textOf(indexing));
  const scoped = render(h(IndexingState, { scope: "Robinhood Chain pools", detail: "Last indexed 40s ago" }));
  assert.ok(scoped.includes("PairFi is still indexing Robinhood Chain pools"));
  assert.ok(scoped.includes("Last indexed 40s ago"));
  assert.match(indexing, /not indexed yet, not that none exist/);

  const unavailable = render(h(UnavailableState, { retry: h("button", { type: "button" }, "Try again"), detail: "Upstream returned 503" }));
  assert.match(unavailable, /role="alert"/);
  assert.ok(unavailable.includes("Data unavailable") && unavailable.includes("Try again") && unavailable.includes("Upstream returned 503"));
  assert.doesNotMatch(render(h(UnavailableState, {})), /role="status"/);

  const loading = render(h(LoadingRows, { rows: 4, label: "Loading pools" }));
  assert.match(loading, /role="status"/);
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /<span class="sr-only">Loading pools<\/span>/);
  assert.equal(count(loading, /<div aria-hidden="true" class="flex items-center/g), 4);
  assert.equal(count(render(h(LoadingRows, {})), /<div aria-hidden="true" class="flex items-center/g), 6);
  assert.equal(count(render(h(LoadingRows, { rows: 500 })), /<div aria-hidden="true" class="flex items-center/g), 24, "rows are capped");
  assert.equal(count(render(h(LoadingRows, { rows: Number.NaN })), /<div aria-hidden="true" class="flex items-center/g), 1);

  for (const [name, html] of Object.entries({ empty, indexing, scoped, unavailable, loading, unavailableDefault: render(h(UnavailableState, {})) })) {
    assert.doesNotMatch(textOf(html), FULL_COVERAGE_CLAIM, `${name} must not claim full coverage`);
    assert.doesNotMatch(textOf(html), BLAMES_DATABASE, `${name} must not blame a database or the local setup`);
    assertClean(html, name);
  }
  assert.doesNotMatch(textOf(render(h(UnavailableState, {}))), /\d/, "an unavailable state shows no numbers");
});

// ---------------------------------------------------------------------------------------------------------------
// Panels, surface, glyphs
// ---------------------------------------------------------------------------------------------------------------
check("PanelHeader, Section, TerminalSurface", () => {
  const header = render(h(PanelHeader, { title: "Pools", description: "Robinhood Chain", actions: h("span", null, "actions"), level: 3, id: "pools-h" }));
  assert.match(header, /<h3 id="pools-h"/);
  assert.ok(header.includes("Pools") && header.includes("Robinhood Chain") && header.includes("actions"));
  assert.match(header, /class="pf-rail"/);
  const section = render(h(Section, { title: "Trending", headingId: "trending-h" }, h("p", null, "body")));
  assert.match(section, /<section aria-labelledby="trending-h"/);
  assert.match(section, /<h2 id="trending-h"/);
  const generated = render(h(Section, { title: "Auto" }, "x"));
  const labelled = generated.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(labelled && generated.includes(`id="${labelled}"`), "generated heading id matches aria-labelledby");

  const surface = render(h(TerminalSurface, { as: "main", id: "main" }, "content"));
  assert.match(surface, /^<main /);
  assert.match(surface, /class="pf-terminal pf-surface"/);
  assert.doesNotMatch(surface, /style=|background/, "the surface paints no background of its own");
  assert.match(render(h(TerminalSurface, { density: "comfortable" })), /data-density="comfortable"/);
});

check("TokenIcon and PairGlyph: safe logos only, flat monogram fallback, decorative", () => {
  const icon = render(h(TokenIcon, { symbol: "weth" }));
  assert.match(icon, /aria-hidden="true"/);
  assert.equal(textOf(icon), "WE");
  assert.doesNotMatch(icon, /<img/);
  for (const logoUrl of ["javascript:alert(1)", "http://insecure.example/logo.png", "not a url", "", null, undefined]) {
    assert.doesNotMatch(render(h(TokenIcon, { symbol: "ZED", logoUrl })), /<img/, String(logoUrl));
  }
  const withLogo = render(h(TokenIcon, { symbol: "WETH", logoUrl: "https://example.com/weth.png" }));
  assert.match(withLogo, /<img[^>]*src="https:\/\/example\.com\/weth\.png"/);
  assert.match(withLogo, /alt=""/);
  assert.match(withLogo, /referrerPolicy="no-referrer"|referrerpolicy="no-referrer"/i);
  assert.equal(textOf(render(h(TokenIcon, {}))), "", "unknown symbol renders an empty mark, not a placeholder letter");
  assert.doesNotMatch(render(h(TokenIcon, { symbol: "$$$" })), />\$/);
  const pair = render(h(PairGlyph, { baseSymbol: "WETH", quoteSymbol: "USDC", size: 24 }));
  assert.match(pair, /^<span aria-hidden="true"/);
  assert.equal(textOf(pair), "WE US");
  assertClean(pair, "PairGlyph");
});

// ---------------------------------------------------------------------------------------------------------------
// DataTable
// ---------------------------------------------------------------------------------------------------------------
type Row = { id: string; name: string; price: string | null; change: number | null; volume: string | null; liq: string | null; href: string | null };
const ROWS: Row[] = [
  { id: "a", name: "WETH / USDC", price: "$3,412.10", change: 12.5, volume: "$1.2M", liq: "$340K", href: "/discovery/markets/4663/v/a" },
  { id: "b", name: "ARB / WETH", price: null, change: null, volume: null, liq: "$12K", href: null },
  { id: "c", name: "ZED / USDC", price: "$0.004", change: 0, volume: "$0", liq: null, href: "/discovery/markets/4663/v/c" },
  { id: "d", name: "NEG / USDC", price: "$1.00", change: -5.2, volume: "$900", liq: "$1K", href: "/discovery/markets/4663/v/d" },
];
const COLUMNS: DataTableColumn<Row>[] = [
  { id: "name", header: "Pair", cell: (r) => h("span", null, r.name), rowHeader: true, sortable: true },
  { id: "price", header: "Price", numeric: true, sortable: true, width: "7rem", cell: (r) => h(MetricValue, { value: r.price, reason: "No recent trade" }) },
  { id: "change", header: "24h", label: "24 hour change", numeric: true, sortable: true, priority: 2, mobile: "value", width: "6rem", cell: (r) => h(ChangeCell, { value: r.change, reason: "Needs 24h of history" }) },
  { id: "volume", header: "Volume", label: "24h volume", numeric: true, sortable: true, priority: 3, mobile: "secondary", cell: (r) => h(MetricValue, { value: r.volume, reason: "Needs 24h of history" }) },
  { id: "liq", header: "Liquidity", numeric: true, priority: 4, mobile: "secondary", cell: (r) => h(MetricValue, { value: r.liq, reason: "No liquidity reading" }) },
];
const table = (props: Partial<DataTableProps<Row>> = {}) =>
  render(h(DataTable<Row>, { label: "Robinhood Chain pools", columns: COLUMNS, rows: ROWS, getRowKey: (r) => r.id, ...props }));

check("DataTable: table semantics, headers, row and cell roles", () => {
  const html = table();
  assert.equal(count(html, /role="table"/g), 1);
  assert.match(html, /role="table" aria-label="Robinhood Chain pools"/);
  assert.equal(count(html, /role="rowgroup"/g), 2);
  assert.equal(openingTags(html, "columnheader").length, 5);
  assert.equal(count(html, /<div role="row"/g), 1 + ROWS.length);
  assert.equal(count(html, /role="rowheader"/g), ROWS.length);
  assert.equal(count(html, /role="cell"/g), ROWS.length * (COLUMNS.length - 1));
  for (const header of ["Pair", "Price", "24h", "Volume", "Liquidity"]) assert.ok(html.includes(header), header);
  assert.match(html, /title="24 hour change"/, "a differing label becomes a tooltip");
  assert.match(html, /data-density="compact"/);
  assert.match(table({ density: "comfortable" }), /data-density="comfortable"/);
  assert.match(html, /data-priority="3"/);
  assert.match(html, /data-mobile="secondary"/);
  assert.match(html, /data-mobile="primary"/, "the first free column is the compact primary");
  assert.match(html, /data-numeric=""/);
  assertClean(html, "DataTable");
});

check("DataTable: aria-sort only on sortable headers, controlled by `sort`", () => {
  const noSortHandler = table({ sort: { columnId: "volume", direction: "desc" } });
  assert.doesNotMatch(noSortHandler, /aria-sort/, "without onSortChange nothing is sortable");
  assert.doesNotMatch(noSortHandler, /class="pf-dt-sort"/);

  const sortedDesc = table({ sort: { columnId: "volume", direction: "desc" }, onSortChange: () => {} });
  const headers = openingTags(sortedDesc, "columnheader");
  const byLabel = (label: string) => headers.find((tag) => tag.includes(`data-label="${label}"`)) ?? "";
  assert.match(byLabel("Pair"), /aria-sort="none"/);
  assert.match(byLabel("Price"), /aria-sort="none"/);
  assert.match(byLabel("24 hour change"), /aria-sort="none"/);
  assert.match(byLabel("24h volume"), /aria-sort="descending"/);
  assert.doesNotMatch(byLabel("Liquidity"), /aria-sort/, "a non-sortable column never carries aria-sort");
  assert.equal(count(sortedDesc, /aria-sort="(ascending|descending)"/g), 1);
  assert.equal(count(sortedDesc, /class="is-on"/g), 1);
  assert.equal(count(sortedDesc, /<button type="button" class="pf-dt-sort"/g), 4);
  assert.match(sortedDesc, /data-active=""/);

  const sortedAsc = table({ sort: { columnId: "price", direction: "asc" }, onSortChange: () => {} });
  assert.match(sortedAsc, /aria-sort="ascending"/);
  const unsorted = table({ sort: null, onSortChange: () => {} });
  assert.equal(count(unsorted, /aria-sort="none"/g), 4);
  assert.equal(count(unsorted, /class="is-on"/g), 0);

  assert.equal(ariaSortFor(false, "x", { columnId: "x", direction: "asc" }), undefined);
  assert.equal(ariaSortFor(true, "x", { columnId: "x", direction: "asc" }), "ascending");
  assert.equal(ariaSortFor(true, "x", { columnId: "x", direction: "desc" }), "descending");
  assert.equal(ariaSortFor(true, "x", { columnId: "y", direction: "desc" }), "none");
  assert.equal(ariaSortFor(true, "x", undefined), "none");
  assert.deepEqual(nextSort(null, "price", "desc"), { columnId: "price", direction: "desc" });
  assert.deepEqual(nextSort({ columnId: "price", direction: "desc" }, "price", "desc"), { columnId: "price", direction: "asc" });
  assert.deepEqual(nextSort({ columnId: "price", direction: "asc" }, "price", "desc"), { columnId: "price", direction: "desc" });
  assert.deepEqual(nextSort({ columnId: "price", direction: "asc" }, "name", "asc"), { columnId: "name", direction: "asc" });
});

check("DataTable: unavailable cells are dashes, measured zeros stay zeros", () => {
  const html = table();
  assert.equal(count(html, /aria-label="unavailable"/g), 4, "price, change and volume of row b, liquidity of row c");
  assert.ok(html.includes(">0.00%<"), "a measured zero change is shown");
  assert.ok(html.includes("$0"), "a measured zero volume is shown");
  assert.match(html, /data-reason="Needs 24h of history"/);
  assertClean(html, "DataTable cells");
});

check("DataTable: rows as links and buttons", () => {
  const links = table({ rowHref: (r) => r.href, rowLabel: (r) => `${r.name}, open market` });
  assert.equal(count(links, /<a /g), 3, "only rows with an href become links");
  assert.equal(count(links, /data-interactive=""/g), 3);
  assert.equal(count(links, /data-pf-rowlink/g), 3);
  assert.match(links, /href="\/discovery\/markets\/4663\/v\/a"/);
  assert.match(links, /aria-label="WETH \/ USDC, open market"/);
  assert.doesNotMatch(links, /aria-label="ARB \/ WETH, open market"/);
  assert.equal(count(links, /<button[^>]*class="pf-dt-link"/g), 0);

  const buttons = table({ onRowClick: () => {}, rowLabel: (r) => `Select ${r.name}` });
  assert.equal(count(buttons, /<button type="button"[^>]*class="pf-dt-link"/g), ROWS.length);
  assert.match(buttons, /aria-label="Select WETH \/ USDC"/);
  assert.equal(count(buttons, /<a /g), 0);

  const plain = table();
  assert.doesNotMatch(plain, /data-interactive|data-pf-rowlink|<a /);
  assert.match(table({ rowHref: () => "/x" }), /prefetch|href="\/x"/);
});

check("DataTable: loading, refreshing, empty and unavailable states", () => {
  const loading = table({ rows: [], loading: true, loadingRows: 3 });
  assert.match(loading, /aria-busy="true"/);
  assert.equal(count(loading, /<div role="row" aria-hidden="true"/g), 3);
  assert.match(loading, /<span role="status" class="sr-only">Loading Robinhood Chain pools<\/span>/);
  assert.doesNotMatch(loading, /pf-dt-link|Nothing to show|\$/, "skeleton rows carry no values");
  assert.equal(count(table({ rows: [], loading: true, loadingRows: 999 }), /<div role="row" aria-hidden="true"/g), 24);

  const refreshing = table({ loading: true });
  assert.match(refreshing, /aria-busy="true"/);
  assert.match(refreshing, /data-refreshing=""/);
  assert.equal(count(refreshing, /<div role="row" aria-hidden="true"/g), 0, "rows already on screen are kept, not replaced by skeletons");
  assert.ok(refreshing.includes("WETH / USDC"));

  const empty = table({ rows: [] });
  assert.ok(empty.includes("Nothing to show"));
  assert.match(empty, /role="status"/);
  assert.equal(openingTags(empty, "columnheader").length, 5, "the header stays so the layout does not jump");
  const customEmpty = table({ rows: [], empty: h(EmptyState, { title: "No pools match" }) });
  assert.ok(customEmpty.includes("No pools match") && !customEmpty.includes("Nothing to show"));
  const noEmpty = table({ rows: [], empty: null });
  assert.doesNotMatch(noEmpty, /Nothing to show|role="status"/);
  assert.doesNotMatch(table({ rows: [], loading: true }), /Nothing to show/);

  const unavailable = table({ unavailable: h(UnavailableState, { retry: h("button", { type: "button" }, "Retry") }) });
  assert.match(unavailable, /role="alert"/);
  assert.ok(unavailable.includes("Retry"));
  assert.doesNotMatch(unavailable, /role="table"|role="row"|WETH/);
  assert.match(unavailable, /data-state="unavailable"/);
  for (const [name, html] of Object.entries({ loading, refreshing, empty, customEmpty, noEmpty, unavailable })) assertClean(html, name);
});

check("DataTable: sticky header, sticky first column, contained scroll, safe inline styles", () => {
  assert.match(table(), /data-sticky-header=""/);
  assert.doesNotMatch(table({ stickyHeader: false }), /data-sticky-header/);
  assert.match(table(), /--pf-dt-top:var\(--pf-header-h, 0px\)/);
  assert.match(table({ stickyTop: "3rem" }), /--pf-dt-top:3rem/);
  assert.doesNotMatch(table({ stickyTop: "3rem;color:red" }), /color:red/);

  assert.doesNotMatch(table({ stickyFirstColumn: true }), /data-sticky-first/, "sticky first column applies to the scroll layout only");
  const scroll = table({ layout: "scroll", stickyFirstColumn: true, minWidth: "60rem" });
  assert.match(scroll, /data-sticky-first=""/);
  assert.match(scroll, /data-layout="scroll"/);
  assert.match(scroll, /--pf-dt-min:60rem/);
  assert.match(table({ layout: "scroll" }), /--pf-dt-min:56rem/);
  assert.doesNotMatch(table(), /--pf-dt-min/);

  const capped = table({ maxHeight: "70dvh" });
  assert.match(capped, /max-height:70dvh/);
  assert.match(capped, /data-scroll="y"/);
  assert.match(capped, /--pf-dt-top:0px/, "inside a contained scroll the header sticks to the container top");
  assert.match(table({ maxHeight: "calc(100dvh - var(--pf-header-h) - 2rem)" }), /max-height:calc\(100dvh - var\(--pf-header-h\) - 2rem\)/);
  const hostile = table({ maxHeight: "70dvh;color:red" });
  assert.doesNotMatch(hostile, /color:red|max-height/);
  assert.doesNotMatch(hostile, /data-scroll/);

  const html = table();
  assert.match(html, /--pf-flex:0 0 7rem/);
  assert.match(html, /--pf-flex:1 1 0/);
  const badWidth = render(
    h(DataTable<Row>, { label: "t", rows: ROWS, getRowKey: (r) => r.id, columns: [{ id: "n", header: "N", cell: (r) => r.name, width: "6rem;color:red" }] }),
  );
  assert.doesNotMatch(badWidth, /color:red/);
  assert.match(badWidth, /--pf-flex:1 1 0/);
});

check("DataTable model helpers", () => {
  assert.deepEqual(resolveMobileRoles(COLUMNS), { name: "primary", price: "hidden", change: "value", volume: "secondary", liq: "secondary" });
  assert.deepEqual(
    resolveMobileRoles([
      { id: "rank", mobile: "hidden" },
      { id: "pair" },
      { id: "price", numeric: true },
      { id: "vol", numeric: true },
    ]),
    { rank: "hidden", pair: "primary", price: "value", vol: "hidden" },
  );
  assert.deepEqual(resolveMobileRoles([{ id: "a", mobile: "primary" }, { id: "b" }, { id: "c", numeric: true }]), { a: "primary", b: "hidden", c: "value" });
  assert.deepEqual(resolveMobileRoles([]), {});
  assert.equal(resolveRowHeaderId(COLUMNS), "name");
  assert.equal(resolveRowHeaderId([{ id: "rank" }, { id: "pair", rowHeader: true }]), "pair");
  assert.equal(resolveRowHeaderId([]), null);
  assert.deepEqual([undefined, 0, 1, 3.4, 6, 9, Number.NaN].map(resolvePriority), [1, 1, 1, 3, 6, 6, 1]);
  assert.equal(sanitizeCssLength("6rem"), "6rem");
  assert.equal(sanitizeCssLength(" 12.5% "), "12.5%");
  assert.equal(sanitizeCssLength("0"), "0");
  assert.equal(sanitizeCssLength("70dvh"), "70dvh");
  assert.equal(sanitizeCssLength("calc(100dvh - 4rem)"), "calc(100dvh - 4rem)");
  assert.equal(sanitizeCssLength("var(--pf-header-h, 0px)"), "var(--pf-header-h, 0px)");
  for (const bad of ["6rem;color:red", "url(x)", "expression(1)", "6", "rem", "", null, undefined, "calc(1px);x", "var(--a){}"]) {
    assert.equal(sanitizeCssLength(bad as never), null, String(bad));
  }
  assert.equal(columnFlexValue("7rem"), "0 0 7rem");
  assert.equal(columnFlexValue(undefined), "1 1 0");
  assert.equal(columnFlexValue("x"), "1 1 0");
});

// ---------------------------------------------------------------------------------------------------------------
// "No NaN / undefined / null" matrix
// ---------------------------------------------------------------------------------------------------------------
check("hostile inputs never render NaN, undefined, null or Infinity", () => {
  const hostile: unknown[] = [null, undefined, Number.NaN, Infinity, -Infinity, "", " ", "NaN", "null", "undefined", "Infinity", "abc", true, false];
  const nodes: Array<[string, ReactElement]> = [];
  nodes.push(["ChangeCell#object", h(ChangeCell, { value: {} as never })]);
  nodes.push(["ChangeCell#array", h(ChangeCell, { value: [] as never })]);
  for (const [index, value] of hostile.entries()) {
    nodes.push([`ChangeCell#${index}`, h(ChangeCell, { value: value as never })]);
    nodes.push([`MetricValue#${index}`, h(MetricValue, { value: value as never })]);
    nodes.push([`StatStrip#${index}`, h(StatStrip, { items: [{ label: "L", value: value as never, sub: value as ReactNode as never }] })]);
    nodes.push([`UnavailableValue#${index}`, h(UnavailableValue, { reason: value as never })]);
    nodes.push([`FreshnessPill#${index}`, h(FreshnessPill, { status: "fresh", ageSeconds: value as never })]);
    nodes.push([`TokenIcon#${index}`, h(TokenIcon, { symbol: value as never, logoUrl: value as never })]);
    nodes.push([`LoadingRows#${index}`, h(LoadingRows, { rows: value as never, label: undefined })]);
    nodes.push([
      `DataTable#${index}`,
      h(DataTable<Row>, {
        label: "t",
        columns: [{ id: "c", header: "C", numeric: true, cell: () => h(ChangeCell, { value: value as never }) }],
        rows: [ROWS[0]],
        getRowKey: (r) => r.id,
        loadingRows: value as never,
      }),
    ]);
  }
  assert.ok(nodes.length > 100);
  for (const [name, node] of nodes) assertClean(render(node), name);
});

// ---------------------------------------------------------------------------------------------------------------
// Source-text guards: header, footer, primitives
// ---------------------------------------------------------------------------------------------------------------
const header = read("components/site-header.tsx");
const footer = read("components/site-footer.tsx");

check("site header keeps every constraint the existing validators assert", () => {
  const nav = header.slice(header.indexOf("const PRIMARY"), header.indexOf("const ALL_NAV"));
  assert.deepEqual([...nav.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]), ["Terminal", "Agents", "Markets", "Portfolio", "Docs"]);
  assert.match(header, /TERMINAL_HOME_HREF/);
  assert.match(header, /href: TERMINAL_HOME_HREF,\s*label: "Terminal"/);
  for (const entry of ['href: "/markets", label: "Markets"', 'href: "/agents", label: "Agents"', 'href: "/portfolio", label: "Portfolio"', 'href: "/docs", label: "Docs"']) {
    assert.ok(header.includes(entry), entry);
  }
  for (const required of ["WalletButton", "GlobalSearch", "PAIRFI TESTNET BETA", "Test assets only", "Robinhood Chain · 4663 · Discovery only", "{activeChain.id}", "PRIVATE PREVIEW"]) {
    assert.ok(header.includes(required), `header lost "${required}"`);
  }
  assert.doesNotMatch(header, /label: "(Compare|Categories|Narratives|Leaderboard|Analytics|Pair Passport|Pair Graph|AI DYOR|Creator)"/);
  assert.doesNotMatch(header, /Create Pair|Instant Pair|href: "\/create-pair"/);
  assert.doesNotMatch(header, /href: "\/(compare|categories|narratives|leaderboard|analytics|discovery)"/);
  assert.doesNotMatch(header, /Trade Copilot|Autonomous Trader/);
  assert.doesNotMatch(header, /["'`]\/discovery/, "the terminal href lives in components/terminal-ui/market-source.ts only");
  const banner = header.slice(header.indexOf("isTestnet"), header.indexOf("liveData"));
  assert.doesNotMatch(banner, /PRIVATE PREVIEW/, "the testnet banner must not mention the private preview");
  assert.ok(header.indexOf("isTestnet") < header.indexOf("liveData"));
  assert.ok(header.includes("<MarketSourceSwitch"), "the header renders the market source selector");
  assert.equal(count(header, /<MarketSourceSwitch/g), 2, "desktop bar and mobile menu");
  assert.match(header, /export function MobileNav/);
  assert.match(header, /export const PRIMARY_NAV/);
  assert.match(header, /export \{ Logo \} from "@\/components\/logo"/);
});

check("site footer keeps its constraints", () => {
  assert.match(footer, /TERMINAL_HOME_HREF/);
  assert.match(footer, /\["Terminal", TERMINAL_HOME_HREF\]/);
  assert.ok(footer.includes('["Agents", "/agents"]'));
  assert.doesNotMatch(footer, /Trade Copilot|Autonomous Trader/);
  assert.match(footer, /does not claim to cover the whole chain/, "the footer states the coverage limit");
});

const TERMINAL_UI_DIR = path.join(ROOT, "components/terminal-ui");
const terminalUiFiles = readdirSync(TERMINAL_UI_DIR).filter((file) => /\.(ts|tsx)$/.test(file));
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

check("terminal-ui is presentational: no data fetching, no wallet, no chain config, no trading affordances", () => {
  assert.ok(terminalUiFiles.includes("index.ts") && terminalUiFiles.length >= 17, terminalUiFiles.join(","));
  for (const file of terminalUiFiles) {
    const source = stripComments(read(`components/terminal-ui/${file}`));
    assert.doesNotMatch(source, /\bfetch\(|useQuery|useSWR|useMutation|axios|XMLHttpRequest/, `${file} fetches data`);
    assert.doesNotMatch(source, /@\/hooks\/|@\/lib\/db|@\/lib\/discovery|@\/lib\/agents|prisma|process\.env/, `${file} reaches into data or config`);
    assert.doesNotMatch(source, /wagmi|useAccount|useSwitchChain|switchChain|useWalletSession|@\/lib\/wagmi|@\/lib\/chain\/config/, `${file} touches wallet or chain configuration`);
    assert.doesNotMatch(source, /["'`>](Buy|Sell|Swap|Trade|Place order|Confirm trade)["'`<]/i, `${file} adds a trading affordance`);
    assert.doesNotMatch(source, /Math\.random|Date\.now|new Date\(/, `${file} renders non-deterministic values`);
    for (const match of source.matchAll(/from\s+"([^"]+)"/g)) {
      const specifier = match[1];
      const allowed =
        specifier.startsWith("./") ||
        ["react", "next/link", "next/navigation", "lucide-react", "@/lib/utils", "@/lib/decimal-plain", "@/lib/token-links", "@/components/ui/skeleton"].includes(specifier);
      assert.ok(allowed, `${file} imports "${specifier}", which is outside the presentational allow-list`);
    }
  }
  const switchSource = stripComments(read("components/terminal-ui/market-source-switch.tsx"));
  assert.doesNotMatch(switchSource, /onClick=\{[^}]*(chain|wallet)/i);
});

check("terminal-ui index exports every primitive", () => {
  const index = read("components/terminal-ui/index.ts");
  for (const name of [
    "TerminalSurface", "DataTable", "ChangeCell", "MetricValue", "StatStrip", "UnavailableValue", "FreshnessPill", "PanelHeader", "Section",
    "EmptyState", "IndexingState", "UnavailableState", "LoadingRows", "MarketSourceSwitch", "marketSourceFor", "PairGlyph", "TokenIcon",
  ]) {
    assert.match(index, new RegExp(`\\b${name}\\b`), name);
  }
  const doc = read("docs/market-terminal/LAYER1_DESIGN_DIRECTION.md");
  for (const name of ["TerminalSurface", "DataTable", "ChangeCell", "MetricValue", "StatStrip", "UnavailableValue", "FreshnessPill", "PanelHeader", "EmptyState", "IndexingState", "UnavailableState", "LoadingRows", "MarketSourceSwitch", "TokenIcon", "PairGlyph"]) {
    assert.ok(doc.includes(name), `design doc does not mention ${name}`);
  }
  assert.ok(doc.split("\n").length <= 70, `design doc must stay a single page (${doc.split("\n").length} lines)`);
});

// ---------------------------------------------------------------------------------------------------------------
// app/globals.css: additive, namespaced, accessible tokens, compiles
// ---------------------------------------------------------------------------------------------------------------
const css = read("app/globals.css");
const MARKER = "/* ==========================================================================\n   PairFi Layer 1";
const markerAt = css.indexOf(MARKER);
// sha256 of app/globals.css as it was before Layer 1 (identical to git HEAD d3ae151). A change here means a GLOBAL token or rule
// changed, which Layer 1 must not do. Update the hash only as a deliberate, reviewed decision.
const PRE_LAYER1_SHA256 = "cf298b48fe28cdb2eccd5909a971e13d18be145857f8dcd26eda65512839ccb4";

check("globals.css: nothing global changed, Layer 1 is one appended block", () => {
  assert.ok(markerAt > 0, "Layer 1 marker missing");
  assert.equal(css.indexOf(MARKER, markerAt + 1), -1, "exactly one Layer 1 block");
  const prefix = css.slice(0, markerAt).trimEnd();
  assert.equal(createHash("sha256").update(prefix).digest("hex"), PRE_LAYER1_SHA256, "the CSS above the Layer 1 block changed");
});

const layer1 = css.slice(markerAt);
const layer1Code = layer1.replace(/\/\*[\s\S]*?\*\//g, "");

check("globals.css: every Layer 1 selector, keyframe, utility and custom property is namespaced", () => {
  const withoutChromeRemap = layer1Code.replace(/\.pf-chrome\s*\{[^}]*\}/, "");
  const classes = [...withoutChromeRemap.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]);
  assert.ok(classes.length > 50, "expected the Layer 1 block to define many classes");
  for (const name of new Set(classes)) {
    // `.is-on` is the one state class set by DataTable on its own sort glyph paths, always as `.pf-dt-sort-glyph path.is-on`.
    assert.ok(name.startsWith("pf-") || name === "is-on", `non-namespaced class .${name}`);
  }
  for (const m of layer1Code.matchAll(/@(keyframes|utility)\s+([\w*-]+)/g)) assert.ok(m[2].startsWith("pf-"), `@${m[1]} ${m[2]} is not namespaced`);
  const declared = [...withoutChromeRemap.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((m) => m[1]);
  for (const name of new Set(declared)) assert.ok(name.startsWith("--pf-") || name.startsWith("--color-pf-"), `non-namespaced custom property ${name}`);
  const remap = layer1Code.match(/\.pf-chrome\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.deepEqual(
    [...remap.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]).sort(),
    ["--border", "--input", "--muted", "--muted-foreground", "--popover", "--popover-foreground", "--radius"],
    "the chrome scope remaps exactly the documented host tokens",
  );
  assert.doesNotMatch(layer1Code, /(^|\n)\s*(:root|\.dark|html|body|\*)\s*[{,]/, "no global selectors in Layer 1");
});

function parseOklch(value: string) {
  const m = value.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*[\d.]+%?)?\s*\)/);
  assert.ok(m, `cannot parse ${value}`);
  return { l: Number(m[1]), c: Number(m[2]), h: Number(m[3]) };
}
function toLinear({ l, c, h }: { l: number; c: number; h: number }): [number, number, number] {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const luminance = (lin: number[]) => 0.2126 * clamp01(lin[0]) + 0.7152 * clamp01(lin[1]) + 0.0722 * clamp01(lin[2]);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

check("globals.css: token contrast (AA), gamut and color-blind separation", () => {
  const scope = layer1Code.match(/\.pf-terminal\s*\{([^}]*)\}/)?.[1] ?? "";
  const token = (name: string) => {
    const value = scope.match(new RegExp(`--pf-${name}:\\s*(oklch\\([^)]*\\))`))?.[1];
    assert.ok(value, `token --pf-${name} missing or not an oklch() value`);
    return parseOklch(value);
  };
  assert.match(scope, /--pf-ink-0:\s*var\(--background\)/, "ink-0 is the host background (no seam)");
  const hostBackground = css.match(/\.dark\s*\{[^}]*--background:\s*(oklch\([^)]*\))/)?.[1];
  assert.ok(hostBackground, "host dark background not found");
  const inks = [parseOklch(hostBackground), token("ink-1"), token("ink-2"), token("ink-3")];
  for (let i = 1; i < inks.length; i += 1) assert.ok(inks[i].l > inks[i - 1].l, "ink surfaces step up in lightness");

  const inGamut = (lin: number[]) => lin.every((v) => v >= -0.0005 && v <= 1.0005);
  const inkLin = inks.map(toLinear);
  for (const lin of inkLin) assert.ok(inGamut(lin), "ink surface outside sRGB");

  for (const name of ["fg-1", "fg-2", "fg-3", "up", "down", "flat", "na", "accent", "warn"]) {
    const lin = toLinear(token(name));
    assert.ok(inGamut(lin), `${name} is outside sRGB, so its contrast would not be what the browser shows`);
    inkLin.forEach((surface, i) => {
      const ratio = contrast(lin, surface);
      assert.ok(ratio >= 4.5, `${name} on ink-${i} is ${ratio.toFixed(2)}:1 (< 4.5:1)`);
    });
  }
  const accent = toLinear(token("accent"));
  assert.ok(contrast(toLinear(token("on-accent")), accent) >= 4.5, "on-accent text over accent fill");
  inkLin.forEach((surface, i) => assert.ok(contrast(accent, surface) >= 3, `focus ring (accent) on ink-${i} is under 3:1`));
  assert.ok(Math.abs(token("up").l - token("down").l) >= 0.15, "up and down must differ in lightness, not only hue, to survive red/green color-vision deficiency");
  assert.match(scope, /--pf-focus:\s*var\(--pf-accent\)/);
  assert.match(layer1Code, /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--pf-focus\)/, "visible focus ring");
  assert.match(layer1Code, /prefers-reduced-motion:\s*reduce/, "reduced-motion rule");
  assert.match(layer1Code, /\.pf-terminal \*/, "reduced-motion is scoped to the terminal");
});

const requireFromRoot = createRequire(path.join(ROOT, "package.json"));
async function compileCss(): Promise<string> {
  const postcss = createRequire(requireFromRoot.resolve("@tailwindcss/postcss"))("postcss");
  const tailwind = requireFromRoot("@tailwindcss/postcss");
  const from = path.join(ROOT, "app/globals.css");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(css, { from });
  return result.css as string;
}

async function main() {
  const compiled = await compileCss();
  check("globals.css compiles with Tailwind and emits the Layer 1 utilities and component CSS", () => {
    for (const needle of [
      ".pf-terminal", "--pf-ink-1", ".pf-dt-row", ".pf-source-link", ".pf-na::after", ".pf-banner", "@keyframes pf-flash-up", "@keyframes pf-flash-down",
      "@container pf-dt", "@container pf-stats", "container: pf-dt / inline-size",
      ".bg-pf-ink-1", ".text-pf-fg-1", ".text-pf-up", ".text-pf-down", ".border-pf-line", ".bg-pf-accent", ".pf-t-sm", ".pf-t-base",
      '.pf-chrome [data-slot="button"][data-variant="default"]',
    ]) {
      assert.ok(compiled.includes(needle), `compiled CSS is missing ${needle}`);
    }
    assert.match(compiled, /\.pf-t-sm\s*\{[^}]*font-size:\s*0?\.75rem/);
    assert.match(compiled, /\.text-up\s*\{/, "existing global utilities are still emitted");
    assert.match(compiled, /--color-pf-ink-0:\s*var\(--pf-ink-0\)|var\(--pf-ink-0\)/);
    // Priority collapse must never overlap the compact layout (ranges are bounded).
    assert.match(compiled, /@container pf-dt \(min-width:\s*40rem\) and \(max-width:\s*47\.999rem\)/);
    assert.match(compiled, /@container pf-dt \(max-width:\s*39\.999rem\)/);
    // The header Button override must live in the utilities layer to beat the host Button utilities.
    const ruleAt = compiled.indexOf('.pf-chrome [data-slot="button"][data-variant="default"] {');
    assert.ok(ruleAt > 0, "Button override rule not found");
    const layerAt = compiled.lastIndexOf("@layer ", ruleAt);
    assert.ok(compiled.slice(layerAt, layerAt + 16).startsWith("@layer utilities"), "Button override is outside the utilities layer");
  });
  console.log(`validate-layer1-ui-primitives: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
