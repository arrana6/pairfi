/**
 * Offline multi-pair architecture checks. Complements forge test MultiPairTest.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function testSchemaOneTokenManyPairs() {
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /model Token \{[\s\S]*pairs\s+Pair\[\]/);
  assert.match(schema, /@@unique\(\[baseToken, quoteAsset\]\)/);
  assert.match(schema, /isPrimary Boolean @default\(true\)/);
  assert.doesNotMatch(schema, /tokenAddress\s+String\s+@unique\s*\n\s*pair/);
}

function testFactoryDoesNotMintOnSecondary() {
  const factory = read("contracts/src/core/PairFiFactory.sol");
  assert.match(factory, /function launchSecondaryPair/);
  assert.match(factory, /Does not mint/);
  assert.match(factory, /safeTransferFrom\(msg\.sender, treasury, activationFee\)/);
  assert.match(factory, /secondaryRequiresPrimaryGraduation/);
  assert.match(factory, /secondaryMinSeedBps/);
  assert.match(factory, /secondaryMinGraduationUsd/);
  assert.match(factory, /minSecondarySeedAmount/);
  assert.match(factory, /secondaryGraduationUsd/);
  assert.match(factory, /MIN_SECONDARY_MIN_SEED_BPS/);
  assert.match(factory, /MAX_SECONDARY_MIN_SEED_BPS = 5_000/);
  assert.match(factory, /MIN_SECONDARY_MIN_GRADUATION_USD = 1_000 ether/);
  assert.match(factory, /MAX_SECONDARY_MIN_GRADUATION_USD = 1_000_000 ether/);
  assert.match(factory, /secondaryMinSeedBps = 500/);
  assert.match(factory, /secondaryMinGraduationUsd = 5_000 ether/);
  assert.doesNotMatch(factory, /constant MIN_SECONDARY_SEED\b/);
  assert.match(factory, /IERC20\(baseToken\)\.totalSupply\(\)/);
  assert.doesNotMatch(factory.slice(factory.indexOf("launchSecondaryPair")), /createToken/);
}

function testIndexerMultiMap() {
  const handlers = read("indexer/handlers.ts");
  assert.match(handlers, /tokenToPairs/);
  assert.match(handlers, /tokenPrimaryPair/);
  assert.doesNotMatch(handlers, /tokenToPair:/);
  assert.match(handlers, /PAIR_ACTIVATION/);
  assert.match(handlers, /CURVE_TRADING/);
  assert.match(handlers, /if \(decoded.eventName === "PairCreated"\)/);
  assert.match(handlers, /isPrimary: prior === 0/);
  assert.match(handlers, /prisma\.pair\.count\(\{ where: \{ baseToken: base \} \}\)/);
  const loop = read("indexer/index.ts") + read("indexer/ingest.ts");
  assert.match(loop, /a\.factory/);
  assert.match(loop, /a\.pairRegistry/);
  assert.match(loop, /a\.feeManager/);
  assert.match(loop, /a\.emergencyManager/);
  assert.match(loop, /a\.treasury/);
  assert.match(loop, /a\.assetRegistry/);
  assert.match(loop, /a\.tokenFactory/);
  assert.match(loop, /resetIndexedDataIfDeploymentChanged/);
  const guard = read("lib/indexer/live-factory.ts");
  assert.match(guard, /indexerFollowsLiveFactory/);
  assert.match(guard, /leftoverPairs/);
  assert.match(read("lib/api/markets.ts"), /indexerFollowsLiveFactory/);
}

function testSearchResolvesTokenAndMarkets() {
  const service = read("lib/data/service.ts");
  assert.match(service, /prisma\.token\.findMany/);
  assert.match(service, /tokens:/);
  const search = read("components/global-search.tsx");
  assert.match(search, /kind: "token"/);
  assert.match(search, /\/tokens\//);
}

function testV4TwoPoolCompatibility() {
  const v4 = read("contracts/test/v4/V4Graduation.t.sol");
  assert.match(v4, /test_sameToken_twoQuotes_twoIndependentV4PoolIds/);
  assert.match(v4, /poolA != poolB/);
}

function testMultiPairForgeCoverage() {
  const test = read("contracts/test/MultiPair.t.sol");
  for (const name of [
    "test_primaryLaunch_isFree_andDoesNotMintOnSecondary",
    "test_duplicateQuote_reverts",
    "test_seedBelowMinimum_reverts",
    "test_seedAtMinimum_works_andGraduationIsNotDust",
    "test_seedAboveMinimum_works",
    "test_previewCurveForSupply_matchesExecution",
    "test_previewUsesLiveTotalSupply_notLaunchConfig",
    "test_previewCurveForSupply_seedBelowMinimum_reverts",
    "test_secondaryBootstrap_capsAndRoles",
    "test_secondaryLaunch_doesNotChangeTradingFees",
    "test_activationFee_revertsWhenQuoteOracleStale",
    "test_creatorAndProtocolFees_accrueSeparatelyPerMarket",
    "test_superAdmin_grantAndRevoke_treasuryRole",
    "test_unauthorizedWithdrawal_reverts",
    "test_reverseQuoteOrder_launchUsdgThenWethEquivalent",
  ]) {
    assert.match(test, new RegExp(name));
  }
}

function testFrontendReadsOnChainSeedMinimum() {
  const panel = read("components/add-pair-panel.tsx");
  assert.match(panel, /minSecondarySeedAmount/);
  assert.match(panel, /previewCurveForSupply/);
  assert.doesNotMatch(panel, /1000n \* 10n \*\* 18n/);
}

function main() {
  testSchemaOneTokenManyPairs();
  testFactoryDoesNotMintOnSecondary();
  testIndexerMultiMap();
  testSearchResolvesTokenAndMarkets();
  testV4TwoPoolCompatibility();
  testMultiPairForgeCoverage();
  testFrontendReadsOnChainSeedMinimum();
  console.log("validate:multi-pair ok");
}

main();
