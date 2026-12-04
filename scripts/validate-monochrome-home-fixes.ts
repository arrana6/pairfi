/**
 * Focused checks for the original-homepage terminal, unranked movers,
 * price labels, FDV gate, mobile clipping, and preserved contracts.
 * Pure and source-level. No network, database, indexer, or Next build.
 *
 * Run: node --import tsx scripts/validate-monochrome-home-fixes.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DiscoveryMarketRow } from "../hooks/use-api";
import { TerminalHeader } from "../components/home/terminal-header";
import { MarketScreener } from "../components/terminal/market-screener";
import { RANKING_WITHHELD_NOTE } from "../components/terminal/market-screener-model";
import { TERMINAL_HOME_HREF } from "../components/terminal-ui/market-source";
import { decideFdv, readPriceProvenance } from "../lib/discovery/price-provenance";
import { previewLockTrading } from "../lib/data/mode";
import { displayedPriceStatus } from "../lib/terminal/token-metrics";

const src = (path: string) => readFileSync(path, "utf8");
const failures: string[] = [];

function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${name}: ${message}`);
    console.error(`FAIL ${name}: ${message}`);
  }
}

function market(): DiscoveryMarketRow {
  return {
    marketKey: "4663:uniswap-v2:0xabc",
    chainId: 4663,
    venueId: "uniswap-v2",
    venueName: "Uniswap V2",
    classification: "UNISWAP_V2",
    pair: "AAA/WETH",
    poolId: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
    poolAddress: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
    base: { address: "0x1111111111111111111111111111111111111111", symbol: "AAA", name: "Aaa" },
    quote: { address: "0x2222222222222222222222222222222222222222", symbol: "WETH", name: "Wrapped Ether" },
    priceQuote: "1",
    priceUsd: "2",
    liquidity: null,
    liquidityUsd: "1000",
    volume24hUsd: null,
    tradeCount: 3,
    trades24h: null,
    buys24h: null,
    sells24h: null,
    metricsCoverage: "incomplete",
    metricsAsOf: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    discoveredAt: "2026-11-01T00:00:00.000Z",
    status: "indexed",
  };
}

check("1 terminal navigation home is /", () => {
  assert.equal(TERMINAL_HOME_HREF, "/");
  assert.notEqual(TERMINAL_HOME_HREF, "/discovery", "mutation: the old destination must fail");
  const header = src("components/site-header.tsx");
  const workspace = src("components/terminal/market-workspace.tsx");
  const home = src("app/(public)/page.tsx");
  assert.match(header, /TERMINAL_HOME_HREF/);
  assert.match(workspace, /const backHref = TERMINAL_HOME_HREF/);
  assert.doesNotMatch(workspace, /terminalScreenerReturnHref\(TERMINAL_HOME_HREF\)/);
  assert.match(home, /HomeView/);
  assert.doesNotMatch(home, /MarketScreener/);
});

check("2 legacy /discovery route is preserved", () => {
  assert.equal(existsSync("app/(public)/discovery/page.tsx"), true);
  const page = src("app/(public)/discovery/page.tsx");
  assert.match(page, /MarketScreener/);
  assert.match(page, /viewAllHref/);
  assert.notEqual(TERMINAL_HOME_HREF, "/discovery");
});

check("3 gainers and losers are not shown as ranked", () => {
  const row = market();
  for (const board of ["gainers", "losers"] as const) {
    const html = renderToStaticMarkup(h(MarketScreener, {
      markets: [row],
      board,
      rankingUnavailable: true,
      rankingReason: "Ranking is not available for this board.",
      viewAllHref: "/discovery",
      footer: h("a", { href: "/discovery?offset=20" }, "Load more pools"),
    }));
    assert.match(html, new RegExp(`${board === "gainers" ? "Gainers" : "Losers"} ranking unavailable`));
    assert.match(html, new RegExp(RANKING_WITHHELD_NOTE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(html, /AAA/);
    assert.doesNotMatch(html, /Load more pools/);
    assert.doesNotMatch(html, /Showing all markets · not ranked/);
  }
  const trending = renderToStaticMarkup(h(MarketScreener, {
    markets: [market()],
    board: "trending",
    rankingUnavailable: true,
    rankingReason: "Volume and Trending ranking runs on the local Discovery database.",
  }));
  assert.match(trending, /AAA/);
  const queries = src("lib/discovery/queries.ts");
  assert.match(queries, /ranking:\s*"unavailable"/);
  assert.doesNotMatch(queries, /ranking:\s*"ranked"/);
});

check("4 view all markets switches to the All board", () => {
  const html = renderToStaticMarkup(h(MarketScreener, {
    markets: [market()],
    board: "gainers",
    rankingUnavailable: true,
    viewAllHref: "/discovery",
  }));
  assert.match(html, /View all markets/);
  assert.match(html, /href="\/discovery"/);
  const board = src("components/terminal/terminal-board.tsx");
  assert.match(board, /View all markets/);
  assert.match(board, /moversUnranked/);
  assert.match(board, /href\(\{ board: undefined, offset: undefined \}\)/);
  assert.doesNotMatch(board, /priceProvenance/);
});

check("5 USD price reliability labels", () => {
  assert.equal(displayedPriceStatus("verified", "unverified", "quote"), "estimate");
  assert.equal(displayedPriceStatus("verified", "missing", "quote"), "estimate");
  assert.equal(displayedPriceStatus("estimate", "unverified", "usd"), "estimate");
  assert.equal(displayedPriceStatus("derived", "unverified", "usd"), "derived");
  assert.equal(displayedPriceStatus("estimate", "verified", "usd"), "verified");
  assert.equal(displayedPriceStatus("verified", "verified", "quote"), "verified");
  assert.equal(displayedPriceStatus("unavailable", "verified", "usd"), "unavailable");
  assert.notEqual(displayedPriceStatus("verified", "unverified", "quote"), "verified", "mutation: unverified must not stay Verified");
  const ribbon = src("components/terminal/token-metric-ribbon.tsx");
  assert.match(ribbon, /verified: "Verified"/);
  assert.match(ribbon, /estimate: "Est\."/);
  assert.match(ribbon, /displayedPriceStatus\(model\.price\.status, model\.usdReliability, "quote"\)/);
  assert.match(ribbon, /displayedPriceStatus\(model\.priceUsd\.status, model\.usdReliability, "usd"\)/);
  const unverified = readPriceProvenance({ reliability: "unverified", observedAt: "2026-12-01T12:00:00.000Z" });
  assert.equal(unverified.grade, "unverified");
  assert.equal(unverified.label, "Price unverified");
  const verified = readPriceProvenance({ reliability: "verified", observedAt: "2026-12-01T12:00:00.000Z" });
  assert.equal(verified.grade, "verified");
  assert.equal(verified.label, "Price verified");
});

check("6 FDV evidence gate is unchanged", () => {
  const verified = readPriceProvenance({ reliability: "verified", observedAt: "2026-12-01T12:00:00.000Z" });
  const shown = decideFdv({ provenance: verified, priceUsd: "0.5", totalSupply: "1000000000000000000", decimals: 18 });
  assert.equal(shown.show, true);
  const unverified = decideFdv({
    provenance: readPriceProvenance({ reliability: "unverified", observedAt: "2026-12-01T12:00:00.000Z" }),
    priceUsd: "0.5",
    totalSupply: "1000000000000000000",
    decimals: 18,
  });
  assert.equal(unverified.show, false);
  if (!unverified.show) assert.match(unverified.reason, /price not verified/);
  const untimestamped = decideFdv({
    provenance: readPriceProvenance({ reliability: "verified" }),
    priceUsd: "0.5",
    totalSupply: "1000000000000000000",
    decimals: 18,
  });
  assert.equal(untimestamped.show, false);
  const gate = src("lib/discovery/price-provenance.ts");
  assert.match(gate, /grade !== "verified"/);
  assert.match(gate, /observedAt/);
});

check("7 mobile status pills stay visible", () => {
  const html = renderToStaticMarkup(h(TerminalHeader, {
    search: h("input", { "aria-label": "Search" }),
    status: {
      freshness: "stale",
      coverage: "incomplete",
      asOf: "2026-11-24T07:12:00.000Z",
      venues: [
        { venueId: "uniswap-v2", label: "Uniswap V2", state: "stale", lastBlock: "10", updatedAt: "2026-11-24T07:12:00.000Z" },
        { venueId: "uniswap-v4", label: "Uniswap V4", state: "stale", lastBlock: "11", updatedAt: "2026-11-24T07:12:00.000Z" },
      ],
      warnings: [],
    },
  }));
  assert.match(html, /Trading/);
  assert.match(html, /Off/);
  assert.match(html, /Not indexed/);
  assert.match(html, /Uniswap V2|V2/);
  const status = html.match(/<dl[^>]*aria-label="Index status"[^>]*>/)?.[0] ?? "";
  assert.match(status, /flex-wrap/);
  assert.doesNotMatch(status, /scrollbar-width:none/);
  const capabilities = html.match(/<nav[^>]*aria-label="DEXOMO capabilities"[^>]*>/)?.[0] ?? "";
  assert.match(capabilities, /flex-wrap/);
});

check("8 mobile content wraps instead of clipping", () => {
  const board = src("components/terminal/terminal-board.tsx");
  const scanners = src("components/home/board-scanners.tsx");
  const agents = src("components/home/agent-capabilities.tsx");
  const home = src("components/home-view.tsx");
  const boards = board.split("\n").find((line) => line.includes('aria-label="Market boards"')) ?? "";
  const venues = board.split("\n").find((line) => line.includes('aria-label="Venues"')) ?? "";
  assert.match(boards, /flex-wrap/);
  assert.doesNotMatch(boards, /scrollbar-width:none/);
  assert.match(venues, /flex-wrap/);
  assert.match(board, /min-w-0 truncate font-medium/);
  assert.match(scanners, /flex-wrap/);
  assert.match(scanners, /scrollbar-width:thin/);
  assert.doesNotMatch(scanners, /scrollbar-width:none/);
  assert.match(agents, /min-w-0 truncate text-\[13px\]/);
  assert.match(home, /min-w-0/);
  assert.doesNotMatch(src("components/home/terminal-header.tsx"), /scrollbar-width:none/);
});

check("9 trading and signing stay locked on a hosted preview", () => {
  assert.equal(previewLockTrading({ VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" }), true);
  assert.equal(previewLockTrading({ VERCEL: "0", PAIRFI_PREVIEW_LOCK_TRADING: "false" }), false, "mutation: an always-true lock would fail");
  assert.equal(previewLockTrading({ PAIRFI_PREVIEW_LOCK_TRADING: "true" }), true);
  const hosted = src("lib/preview/hosted-trading-lock.ts");
  assert.match(hosted, /previewLockTrading:\s*true/);
  const mode = src("lib/data/mode.ts");
  assert.match(mode, /if \(env\.VERCEL === "1"\) return true/);
  assert.match(mode, /PAIRFI_ENABLE_V4_TRADING/);
});

check("10 discovery and DYOR contracts are preserved", () => {
  const queries = src("lib/discovery/queries.ts");
  assert.match(queries, /ranking:\s*"unavailable"/);
  assert.match(queries, /4663|ROBINHOOD_CHAIN_ID|chainId/);
  const passport = src("lib/intel/research-passport.ts");
  assert.match(passport, /Research Passport/);
  assert.match(src("app/api/intel/dyor/[chainId]/[address]/route.ts"), /Research Passport/);
  assert.equal(existsSync("scripts/validate-dyor-research-passport.ts"), true);
  assert.match(src("lib/discovery/price-provenance.ts"), /BOARD_PRICE_PROVENANCE_WARNING/);
});

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nvalidate-monochrome-home-fixes: PASS");
