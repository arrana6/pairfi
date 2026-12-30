import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifySearchEvidence, CHAIN_LOOKUP_ENABLED, searchEvidenceMessage } from "../lib/product/search-evidence";
import { pairSurfaceMayWrite } from "../lib/product/pair-execution";
import { tokenIndexMessage, tokenIndexView } from "../lib/product/token-index-state";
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
assert.match(pair, /writeSurface="pair-page"/);
assert.equal(pairSurfaceMayWrite("pair-page"), false);
assert.equal(pairSurfaceMayWrite("protocol"), true);
let pairWriteRan = false;
if (pairSurfaceMayWrite("pair-page")) pairWriteRan = true;
assert.equal(pairWriteRan, false);
if (pairSurfaceMayWrite("protocol")) pairWriteRan = true;
assert.equal(pairWriteRan, true);
assert.doesNotMatch(pair, /writeContract|sendTransaction/);
const claim = pair.slice(pair.indexOf("const claim = async"), pair.indexOf("return (", pair.indexOf("const claim = async")));
assert.match(claim, /if \(!pairSurfaceMayWrite\("pair-page"\)\) return;/);
assert.ok(claim.indexOf("if (!pairSurfaceMayWrite(\"pair-page\")) return;") < claim.indexOf("tx.run"), "creator fee claim must return before a write");

const panel = readFileSync("components/trading-panel.tsx", "utf8");
assert.match(panel, /writeSurface = "protocol"/);
const handlerBounds = ["const submit = async", "const graduate = async", "const faucet = async", "const isMockFaucetAsset"] as const;
for (let i = 0; i < handlerBounds.length - 1; i++) {
  const name = handlerBounds[i];
  const body = panel.slice(panel.indexOf(name), panel.indexOf(handlerBounds[i + 1]));
  assert.match(body, /if \(writesLocked\) return;/, name);
  assert.ok(body.indexOf("if (writesLocked) return;") < body.indexOf("tx.run"), `${name} must return before a write`);
}
assert.match(panel, /if \(writesLocked\) return; void switchChainAsync/);

assert.equal(tokenIndexView({ addressShape: true, error: true, errorCode: "NATIVE_API_UNAVAILABLE", hasRecord: false }), "unavailable");
assert.equal(tokenIndexView({ addressShape: true, error: true, errorCode: null, hasRecord: false }), "unavailable");
assert.equal(tokenIndexView({ addressShape: true, error: true, errorCode: "TOKEN_NOT_INDEXED", hasRecord: false }), "not-indexed");
assert.equal(tokenIndexView({ addressShape: true, error: false, hasRecord: false }), "not-indexed");
assert.equal(tokenIndexView({ addressShape: true, error: false, hasRecord: true }), "ready");
assert.match(tokenIndexMessage("unavailable"), /existence stays unknown/);
assert.doesNotMatch(tokenIndexMessage("unavailable"), /No indexed DEXOMO token record/);
assert.match(tokenIndexMessage("not-indexed"), /not saying the contract is absent/);
assert.match(readFileSync("app/(public)/tokens/[address]/page.tsx", "utf8"), /tokenIndexView/);
assert.match(readFileSync("app/(public)/markets/page.tsx", "utf8"), /4663|ROBINHOOD_CHAIN_ID/);
assert.match(readFileSync("app/(public)/markets/page.tsx", "utf8"), /ROBINHOOD_TESTNET_CHAIN_ID/);
assert.match(readFileSync("components/home/board-scanners.tsx", "utf8"), /scrollbar-width:thin/);
assert.match(readFileSync("components/home/board-scanners.tsx", "utf8"), /whitespace-normal/);
assert.match(readFileSync("components/terminal/terminal-board.tsx", "utf8"), /useSearch\(q, "terminal"\)/);
assert.match(readFileSync("components/terminal/terminal-board.tsx", "utf8"), /Robinhood Chain Testnet 46630 is not included/);

console.log("validate-terminal-markets-phase2: ok");
