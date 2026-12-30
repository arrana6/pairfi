/**
 * Mobile agent-card constraints, Gainers empty actions, and the TEST ONLY visual fixture.
 * No network, database, or hosted flag. Run: node --import tsx scripts/validate-mobile-agent-fixture.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentCapabilities } from "../components/home/agent-capabilities";
import { unavailableBoardActions } from "../components/terminal/board-empty-actions";
import { previewLockTrading } from "../lib/data/mode";
import {
  FIXTURE_POOLS,
  VISUAL_FIXTURE_NOTICE,
  visualFixtureDetail,
  visualFixtureEnabled,
  visualFixtureTerminal,
} from "../lib/dev/visual-fixture";
import { decideFdv, readPriceProvenance } from "../lib/discovery/price-provenance";
import { buildTokenMetrics, displayedPriceStatus } from "../lib/terminal/token-metrics";
import { TERMINAL_HOME_HREF } from "../components/terminal-ui/market-source";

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

check("agent cards can shrink inside the mobile grid", () => {
  const agents = src("components/terminal/terminal-agents.tsx");
  const cards = src("components/home/agent-capabilities.tsx");
  assert.match(agents, /grid min-w-0 gap-3 lg:grid-cols-3/);
  assert.match(agents, /min-w-0 lg:col-span-1/);
  assert.doesNotMatch(cards, /overflow-hidden/);
  assert.match(cards, /w-full min-w-0 max-w-full/);
  assert.match(cards, /Pick a market/);
  assert.match(cards, /Configure/);
  const html = renderToStaticMarkup(h(AgentCapabilities));
  assert.match(html, /Pick a market/);
  assert.match(html, /Configure/);
  assert.match(html, /min-w-0/);
  assert.doesNotMatch(html, /overflow-hidden/);
});

check("ranking-unavailable and source-unavailable stay separate", () => {
  const board = src("components/terminal/terminal-board.tsx");
  const ranking = board.indexOf(") : moversUnranked ?");
  const down = board.indexOf(") : unavailable ?");
  assert.ok(ranking > 0 && down > ranking, "ranking explanation stays ahead of the unavailable state");
  assert.match(board, /View all markets/);
  const all = "/";
  const tries = [
    { href: "/?board=new", label: "Try New" },
    { href: "/?board=volume", label: "Try Volume" },
    { href: "/?board=trending", label: "Try Trending" },
  ];
  const gainers = unavailableBoardActions("gainers", tries, all);
  assert.equal(gainers[0]?.label, "View all markets");
  assert.equal(gainers[0]?.href, all);
  assert.deepEqual(gainers.slice(1), tries);
  assert.deepEqual(unavailableBoardActions("all", tries, all), tries);
  assert.equal(unavailableBoardActions("losers", [{ href: all, label: "View all markets" }], all).length, 1);
  const ranked = visualFixtureTerminal(new URLSearchParams("board=gainers"));
  assert.equal(ranked.markets.length, 0);
  assert.equal(ranked.discoveryError, null);
  assert.match(ranked.rankingError ?? "", /ranking is not available/);
  assert.equal(ranked.board, "all");
  const downPayload = visualFixtureTerminal(new URLSearchParams("board=gainers&fixtureCase=unavailable"));
  assert.equal(downPayload.markets.length, 0);
  assert.equal(downPayload.rankingError ?? null, null);
  assert.match(downPayload.discoveryError ?? "", /no markets are claimed/);
});

check("fixture prices, FDV, and back navigation", () => {
  const unverified = visualFixtureDetail(4663, "uniswap-v2", FIXTURE_POOLS.unverified);
  const verified = visualFixtureDetail(4663, "uniswap-v2", FIXTURE_POOLS.verified);
  const missing = visualFixtureDetail(4663, "uniswap-v2", FIXTURE_POOLS.missing);
  assert.ok(unverified && verified && missing);
  assert.match(unverified.fixtureNotice, /TEST ONLY/);
  const now = Date.parse("2026-12-04T08:00:00.000Z");
  const unverifiedModel = buildTokenMetrics(unverified.market, { state: "ready", candles: [] }, now);
  const verifiedModel = buildTokenMetrics(verified.market, { state: "ready", candles: [] }, now);
  const missingModel = buildTokenMetrics(missing.market, { state: "ready", candles: [] }, now);
  assert.equal(readPriceProvenance(unverified.market.priceProvenance).label, "Price unverified");
  assert.equal(displayedPriceStatus(unverifiedModel.price.status, unverifiedModel.usdReliability, "quote"), "estimate");
  assert.notEqual(displayedPriceStatus(unverifiedModel.priceUsd.status, unverifiedModel.usdReliability, "usd"), "verified");
  assert.equal(displayedPriceStatus(unverifiedModel.priceUsd.status, unverifiedModel.usdReliability, "usd"), "derived");
  assert.equal(unverifiedModel.fdv.status, "unavailable");
  assert.match(unverifiedModel.fdv.basis, /price not verified/);
  assert.equal(verifiedModel.usdReliability, "verified");
  assert.equal(displayedPriceStatus(verifiedModel.priceUsd.status, verifiedModel.usdReliability, "usd"), "verified");
  assert.notEqual(verifiedModel.fdv.status, "unavailable");
  assert.match(verifiedModel.fdv.value ?? "", /^\$/);
  assert.equal(missingModel.priceUsd.status, "unavailable");
  assert.equal(missingModel.fdv.status, "unavailable");
  assert.equal(missingModel.priceUsd.value, null);
  const unreliable = decideFdv({
    provenance: readPriceProvenance({ reliability: "unreliable", observedAt: "2026-11-01T00:00:00.000Z", reasons: ["dust_last_swap"] }),
    priceUsd: "1.25",
    totalSupply: "1000000000000000000000000",
    decimals: 18,
  });
  assert.equal(unreliable.show, false);
  assert.equal(TERMINAL_HOME_HREF, "/");
  assert.match(src("components/terminal/market-workspace.tsx"), /const backHref = TERMINAL_HOME_HREF/);
  assert.match(src("components/terminal/market-workspace.tsx"), /data-fixture-notice/);
});

check("fixture cannot turn on in a hosted build and does not trade", () => {
  assert.equal(visualFixtureEnabled({ NODE_ENV: "production", DEXOMO_VISUAL_FIXTURE: "1" }), false);
  assert.equal(visualFixtureEnabled({ NODE_ENV: "development", VERCEL: "1", DEXOMO_VISUAL_FIXTURE: "1" }), false);
  assert.equal(visualFixtureEnabled({ NODE_ENV: "development", DEXOMO_VISUAL_FIXTURE: "1" }), true);
  assert.equal(visualFixtureEnabled({ NODE_ENV: "development" }), false, "mutation: the flag must be required");
  const rows = visualFixtureTerminal(new URLSearchParams());
  assert.ok(rows.markets.every((row) => row.tradingEnabled === false));
  assert.match(rows.warnings?.[0] ?? "", /TEST ONLY/);
  assert.equal(previewLockTrading({ VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" }), true);
  assert.match(VISUAL_FIXTURE_NOTICE, /not a Discovery market/);
  assert.equal(visualFixtureDetail(46630, "uniswap-v2", FIXTURE_POOLS.verified), null);
});

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nvalidate-mobile-agent-fixture: PASS");
