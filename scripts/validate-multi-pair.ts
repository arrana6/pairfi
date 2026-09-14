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
  assert.match(factory, /MIN_SECONDARY_SEED/);
  assert.doesNotMatch(factory.slice(factory.indexOf("launchSecondaryPair")), /createToken/);
}

function testIndexerMultiMap() {
  const handlers = read("indexer/handlers.ts");
  assert.match(handlers, /tokenToPairs/);
  assert.match(handlers, /tokenPrimaryPair/);
  assert.doesNotMatch(handlers, /tokenToPair:/);
  assert.match(handlers, /PAIR_ACTIVATION/);
  assert.match(handlers, /CURVE_TRADING/);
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
    "test_activationFee_goes100PercentToTreasury",
    "test_creatorAndProtocolFees_accrueSeparatelyPerMarket",
    "test_superAdmin_grantAndRevoke_treasuryRole",
    "test_unauthorizedWithdrawal_reverts",
    "test_reverseQuoteOrder_launchUsdgThenWethEquivalent",
  ]) {
    assert.match(test, new RegExp(name));
  }
}

function main() {
  testSchemaOneTokenManyPairs();
  testFactoryDoesNotMintOnSecondary();
  testIndexerMultiMap();
  testSearchResolvesTokenAndMarkets();
  testV4TwoPoolCompatibility();
  testMultiPairForgeCoverage();
  console.log("validate:multi-pair ok");
}

main();
