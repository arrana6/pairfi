import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifySearchEvidence, CHAIN_LOOKUP_ENABLED, searchEvidenceMessage } from "../lib/product/search-evidence";
import { tradeLiquidityEvidence, tradingEligibility } from "../lib/product/trade-eligibility";

assert.equal(CHAIN_LOOKUP_ENABLED, false);
assert.equal(classifySearchEvidence({ query: "0xabc", loading: false, error: false, indexedHit: false }), "invalid");
assert.equal(classifySearchEvidence({ query: `0x${"ab".repeat(20)}`, loading: false, error: false, indexedHit: true }), "indexed");
assert.equal(classifySearchEvidence({ query: `0x${"ab".repeat(20)}`, loading: false, error: false, indexedHit: false, verifiedByApprovedLookup: true }), "not-indexed");
assert.equal(classifySearchEvidence({ query: `0x${"cd".repeat(32)}`, loading: false, error: false, indexedHit: false }), "not-indexed");
assert.equal(classifySearchEvidence({ query: `0x${"ab".repeat(20)}`, loading: false, error: true, indexedHit: false }), "lookup-unavailable");
assert.equal(classifySearchEvidence({ query: "robin", loading: false, error: false, indexedHit: false }), "name-miss");
assert.match(searchEvidenceMessage("not-indexed", "terminal"), /not a claim that the contract is absent/);
assert.doesNotMatch(readFileSync("lib/product/search-evidence.ts", "utf8"), /eth_|fetch\(|http/);

assert.equal(tradeLiquidityEvidence({ liquidityUsd: null }), "unavailable");
assert.equal(tradeLiquidityEvidence({ liquidityUsd: "1", dataSource: "indexer" }), "historical");
assert.equal(tradeLiquidityEvidence({ liquidityUsd: "1", dataSource: "live" }), "unknown");
assert.equal(tradingEligibility("historical").eligible, false);
assert.equal(tradingEligibility("unknown").eligible, false);
assert.equal(tradingEligibility("unavailable").eligible, false);
assert.equal(tradingEligibility("trusted-current").eligible, false);

const pair = readFileSync("app/(public)/pairs/[pairId]/page.tsx", "utf8");
assert.match(pair, /<fieldset disabled/);
assert.match(pair, /<TradingPanel/);
assert.match(readFileSync("app/(public)/markets/page.tsx", "utf8"), /4663|ROBINHOOD_CHAIN_ID/);
assert.match(readFileSync("app/(public)/markets/page.tsx", "utf8"), /ROBINHOOD_TESTNET_CHAIN_ID/);
assert.match(readFileSync("components/home/board-scanners.tsx", "utf8"), /scrollbar-width:thin/);
assert.match(readFileSync("components/home/board-scanners.tsx", "utf8"), /whitespace-normal/);
assert.match(readFileSync("components/terminal/terminal-board.tsx", "utf8"), /useSearch\(q, "terminal"\)/);
assert.match(readFileSync("components/terminal/terminal-board.tsx", "utf8"), /Robinhood Chain Testnet 46630 is not included/);

console.log("validate-terminal-markets-phase2: ok");
