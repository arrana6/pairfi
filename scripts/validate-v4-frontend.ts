/**
 * Offline V4 frontend graduation-state checks.
 * Does not connect to a database, send transactions, or read private keys.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl } from "@/lib/chain/config";
import { classifyGraduationKind } from "@/lib/graduation";
import {
  FRONTEND_STATE_FIXTURES,
  IDENTITY_LABELS,
  canExecuteTrade,
  formatV4FeeTier,
  isV2Graduated,
  isV4Graduated,
  looksLikeContractAddress,
  looksLikeV4PoolId,
  marketGraduationKind,
  marketStatusLabel,
  searchMatchKind,
  searchMatchLabel,
  shortBytes32,
  tradeExecutionSpender,
  tradingVenue,
} from "@/lib/product/graduation";

const ROOT = process.cwd();
const POOL_ID = FRONTEND_STATE_FIXTURES.V4_GRADUATED.v4.poolId;
const V2_POOL = FRONTEND_STATE_FIXTURES.V2_GRADUATED.ammPool;
const LOCKER = FRONTEND_STATE_FIXTURES.V4_GRADUATED.v4.locker;
const HOOK = FRONTEND_STATE_FIXTURES.V4_GRADUATED.v4.hook;
const CURVE = "0x4444444444444444444444444444444444444444";
const ROUTER = "0x5555555555555555555555555555555555555555";
const FORK_PAIRFI = "0x007Ca052aBB9dCC918428Cc1092071F3318b2200";

function testFixturesCoverThreeStates() {
  const curve = FRONTEND_STATE_FIXTURES.ACTIVE_CURVE;
  const v2 = FRONTEND_STATE_FIXTURES.V2_GRADUATED;
  const v4 = FRONTEND_STATE_FIXTURES.V4_GRADUATED;
  assert.equal(v4.ammPool, null);
  assert.equal(tradingVenue(curve), "curve");
  assert.equal(tradingVenue(v2), "v2");
  assert.equal(tradingVenue(v4), "v4");
  assert.equal(marketGraduationKind(curve), "NONE");
  assert.equal(isV4Graduated(curve), false);
  assert.equal(isV2Graduated(v2), true);
  assert.equal(isV4Graduated(v4), true);
}

function testVenueDoesNotTreatV4AsCurveOrV2() {
  const v4 = FRONTEND_STATE_FIXTURES.V4_GRADUATED;
  assert.equal(tradingVenue(v4), "v4");
  assert.notEqual(tradingVenue(v4), "curve");
  assert.notEqual(tradingVenue(v4), "v2");
  assert.equal(canExecuteTrade("v4", false), false);
  assert.equal(tradeExecutionSpender("v4", CURVE, ROUTER), null);
}

function testV2LegacyStillUsesAmm() {
  const v2 = FRONTEND_STATE_FIXTURES.V2_GRADUATED;
  assert.equal(tradingVenue(v2), "v2");
  assert.equal(canExecuteTrade("v2", false), true);
  assert.equal(tradeExecutionSpender("v2", CURVE, ROUTER), ROUTER);
  assert.equal(v2.v4, null);
}

function testActiveCurveUnchanged() {
  const curve = FRONTEND_STATE_FIXTURES.ACTIVE_CURVE;
  assert.equal(tradingVenue(curve), "curve");
  assert.equal(canExecuteTrade("curve", false), true);
  assert.equal(tradeExecutionSpender("curve", CURVE, ROUTER), CURVE);
  assert.equal(marketStatusLabel("ACTIVE_CURVE"), "Bonding Curve");
  assert.equal(isV4Graduated(curve), false);
  assert.equal(isV2Graduated(curve), false);
}

function testPreviewLock() {
  assert.equal(canExecuteTrade("curve", true), false);
  assert.equal(canExecuteTrade("v2", true), false);
  assert.equal(canExecuteTrade("v4", true), false);
  assert.equal(canExecuteTrade("v4", false), false);
}

function testGraduatedWithoutAmmPoolIsNotBroken() {
  const v4 = { status: "GRADUATED" as const, ammPool: null, v4: { poolId: POOL_ID } };
  assert.equal(classifyGraduationKind(v4), "V4");
  assert.equal(marketGraduationKind(v4), "V4");
  assert.equal(tradingVenue({ ...v4, graduationKind: "V4" }), "v4");
  assert.equal(marketStatusLabel("GRADUATED", "V4"), "Graduated · V4");
  assert.equal(marketStatusLabel("GRADUATED", "V2"), "Graduated · V2");
  assert.notEqual(marketStatusLabel("GRADUATED"), "Graduated · AMM");
}

function testMissingOptionalV4Data() {
  const minimal = FRONTEND_STATE_FIXTURES.V4_GRADUATED_MINIMAL;
  assert.equal(minimal.ammPool, null);
  assert.equal(tradingVenue(minimal), "v4");
  assert.equal(isV4Graduated(minimal), true);
  assert.equal(canExecuteTrade(tradingVenue(minimal), false), false);
  assert.equal("locker" in (minimal.v4 as object) ? (minimal.v4 as { locker?: string }).locker : undefined, undefined);
}

function testPoolIdIsNotAnExplorerAddress() {
  assert.equal(explorerUrl("bytes32", POOL_ID), null);
  assert.equal(looksLikeV4PoolId(POOL_ID), true);
  assert.equal(looksLikeContractAddress(POOL_ID), false);
  assert.equal(looksLikeContractAddress(V2_POOL), true);
  assert.equal(looksLikeV4PoolId(V2_POOL), false);
  assert.match(shortBytes32(POOL_ID), /^\s*0xabab\.\.\.abab\s*$/);
}

function testIdentityLabels() {
  assert.equal(IDENTITY_LABELS.token, "Token Contract Address");
  assert.equal(IDENTITY_LABELS.curve, "Bonding Curve Address");
  assert.equal(IDENTITY_LABELS.v2Pool, "V2 Pool Address");
  assert.equal(IDENTITY_LABELS.v4PoolId, "V4 Pool ID");
  assert.equal(IDENTITY_LABELS.locker, "Graduation Locker");
  assert.equal(IDENTITY_LABELS.hook, "Graduation Hook");
}

function testSearchLabels() {
  const market = { ammPool: V2_POOL, v4: { poolId: POOL_ID, locker: LOCKER, hook: HOOK } };
  assert.equal(searchMatchLabel(searchMatchKind(POOL_ID, market)), IDENTITY_LABELS.v4PoolId);
  assert.equal(searchMatchLabel(searchMatchKind(LOCKER, market)), IDENTITY_LABELS.locker);
  assert.equal(searchMatchLabel(searchMatchKind(HOOK, market)), IDENTITY_LABELS.hook);
  assert.equal(searchMatchLabel(searchMatchKind(V2_POOL, market)), IDENTITY_LABELS.v2Pool);
  assert.notEqual(searchMatchLabel(searchMatchKind(POOL_ID, market)), "Contract");
  assert.notEqual(searchMatchLabel(searchMatchKind(POOL_ID, market)), "CA");
  assert.notEqual(searchMatchLabel(searchMatchKind(POOL_ID, market)), "Pool Address");
}

function testFeeTier() {
  assert.equal(formatV4FeeTier(3000), "0.30%");
  assert.equal(formatV4FeeTier(500), "0.05%");
}

function testTradingPanelSourceHasNoV4Execution() {
  const src = readFileSync(join(ROOT, "components/trading-panel.tsx"), "utf8");
  assert.match(src, /if \(onV4\)/);
  assert.match(src, /canExecuteTrade\(venue, previewLocked\)/);
  assert.match(src, /tradeExecutionSpender\(venue, curve, router\)/);
  assert.doesNotMatch(src, /Universal Router|universalRouter|Permit2/i);
  const v4Start = src.indexOf("if (onV4)");
  const v4End = src.indexOf('if (m.status === "GRADUATED" && !onAmm)');
  assert.ok(v4Start >= 0 && v4End > v4Start);
  const v4Block = src.slice(v4Start, v4End);
  assert.doesNotMatch(v4Block, /onClick=\{submit\}/);
  assert.doesNotMatch(v4Block, /onClick=\{graduate\}/);
  assert.doesNotMatch(v4Block, /swapExactTokensForTokens/);
  assert.doesNotMatch(v4Block, /functionName: "buy"/);
  assert.doesNotMatch(v4Block, /functionName: "sell"/);
  assert.doesNotMatch(v4Block, />Buy /);
  assert.doesNotMatch(v4Block, />Sell /);
  assert.match(v4Block, /V4 liquidity live/);
  assert.match(v4Block, /kind="bytes32"/);
}

function testExplorerLinkNeverAddressesBytes32() {
  const src = readFileSync(join(ROOT, "components/explorer-link.tsx"), "utf8");
  assert.match(src, /kind === "bytes32"/);
  assert.match(src, /copyOnly/);
  const cfg = readFileSync(join(ROOT, "lib/chain/config.ts"), "utf8");
  assert.match(cfg, /if \(kind === "bytes32"\) return null/);
}

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    if (name.name === "node_modules" || name.name === ".next" || name.name === "lib/generated") continue;
    const p = join(dir, name.name);
    if (name.isDirectory()) collectSourceFiles(p, acc);
    else if (/\.(ts|tsx|md)$/.test(name.name)) acc.push(p);
  }
  return acc;
}

function testNoLocalForkPairFiAddresses() {
  const roots = ["app", "components", "lib/product", "lib/chain", "hooks", "docs"].map((d) => join(ROOT, d));
  for (const dir of roots) {
    if (!existsSync(dir)) continue;
    for (const file of collectSourceFiles(dir)) {
      const text = readFileSync(file, "utf8");
      assert.equal(text.toLowerCase().includes(FORK_PAIRFI.toLowerCase()), false, `fork PairFi address leaked in ${file}`);
    }
  }
}

function testRoutingBoundaryDoc() {
  const doc = readFileSync(join(ROOT, "docs/v4-frontend-integration.md"), "utf8");
  for (const line of [
    "V4 FRONTEND DISPLAY: IMPLEMENTED",
    "V4 GRADUATION DATA: IMPLEMENTED",
    "V4 PRODUCTION SWAP ROUTING: NOT YET IMPLEMENTED",
    "V4 SWAP INDEXING: NOT YET IMPLEMENTED",
    "UNIVERSAL ROUTER SELECTION: NOT YET FINALIZED",
  ]) {
    assert.match(doc, new RegExp(line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
}

function main() {
  testFixturesCoverThreeStates();
  testVenueDoesNotTreatV4AsCurveOrV2();
  testV2LegacyStillUsesAmm();
  testActiveCurveUnchanged();
  testPreviewLock();
  testGraduatedWithoutAmmPoolIsNotBroken();
  testMissingOptionalV4Data();
  testPoolIdIsNotAnExplorerAddress();
  testIdentityLabels();
  testSearchLabels();
  testFeeTier();
  testTradingPanelSourceHasNoV4Execution();
  testExplorerLinkNeverAddressesBytes32();
  testNoLocalForkPairFiAddresses();
  testRoutingBoundaryDoc();
  console.log("validate-v4-frontend: ok");
}

main();
