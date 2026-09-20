/**
 * PairFi V1 home market explorer tests. Deterministic. No hosted DB. No 4663 writes.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { homeTrendingScore, parseHomeBoard, parseHomeVenue, clampHomeLimit } from "@/lib/home/ranking";
import { percentChange } from "@/lib/home/change";
import {
  historyCheckpointVenueId,
  historyResumeFrom,
  provenVenueStartBlock,
  V2_FACTORY_START,
  V4_POOL_MANAGER_START,
} from "@/lib/discovery/start-blocks";
import { venueChipLabel } from "@/lib/discovery/graph-model";

const ROOT = resolve(process.cwd());

function read(rel: string) {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

function testStartBlocksProven() {
  assert.equal(V4_POOL_MANAGER_START.startBlock, 9070n);
  assert.equal(V2_FACTORY_START.startBlock, 8928n);
  assert.match(V4_POOL_MANAGER_START.txHash, /^0x4fb28d/);
  assert.match(V2_FACTORY_START.txHash, /^0x2fc08b/);
  assert.equal(provenVenueStartBlock("uniswap-v4"), 9070n);
  assert.equal(provenVenueStartBlock("uniswap-v2"), 8928n);
  assert.equal(historyCheckpointVenueId("uniswap-v4"), "uniswap-v4-history");
  assert.equal(historyCheckpointVenueId("uniswap-v2"), "uniswap-v2-history");
}

function testHistoryDoesNotCollideWithLive() {
  const cp = {
    id: "4663:uniswap-v4-history",
    chainId: 4663,
    venueId: "uniswap-v4-history",
    lastBlock: 12_000n,
    safeBlock: 11_992n,
    startBlock: 9070n,
  };
  assert.equal(historyResumeFrom(cp, 9070n), 11_993n);
  assert.equal(historyResumeFrom(undefined, 9070n), 9070n);
  const live = read("indexer/discovery/index.ts");
  const backfill = read("indexer/discovery/backfill.ts");
  assert.match(live, /pnpm discovery:indexer|discovery indexer/);
  assert.doesNotMatch(live, /uniswap-v4-history/);
  assert.match(backfill, /uniswap-v4-history|historyCheckpoint/);
  assert.match(read("package.json"), /discovery:backfill/);
  assert.match(read("package.json"), /discovery:indexer/);
}

function testPairFiFirstAndTrending() {
  assert.equal(parseHomeBoard("trending"), "trending");
  assert.equal(parseHomeBoard("nope"), "all");
  assert.equal(parseHomeVenue("uniswap-v4"), "uniswap-v4");
  assert.equal(clampHomeLimit(999), 50);
  const quietPairFi = homeTrendingScore({ volume24hUsd: "0", trades24h: 0, lastTradeAt: null });
  const activeExternal = homeTrendingScore({
    volume24hUsd: "5000",
    trades24h: 40,
    lastTradeAt: new Date().toISOString(),
  });
  assert.ok(activeExternal > quietPairFi);
  assert.equal(percentChange("2", "3"), "50");
  assert.equal(percentChange(null, "3"), null);
}

function testVenueChips() {
  assert.equal(venueChipLabel({ classification: "PAIRFI_NATIVE" }), "PairFi");
  assert.equal(venueChipLabel({ venueId: "uniswap-v4" }), "Uniswap V4");
  assert.equal(venueChipLabel({ venueId: "uniswap-v2" }), "Uniswap V2");
}

function testPublicV1Surfaces() {
  const home = read("components/home-view.tsx");
  const hero = home.slice(home.indexOf("<section className=\"relative overflow-hidden"), home.indexOf("<HomeMarkets"));
  assert.match(hero, /Launch a pair/);
  assert.match(hero, /Explore markets/);
  assert.match(home, /<HomeMarkets/);
  assert.ok(home.indexOf("<HomeMarkets") < home.indexOf("<DiscoveryNav"));
  const markets = read("components/home-markets.tsx");
  assert.match(markets, /Live Robinhood Markets/);
  assert.doesNotMatch(markets, /placeholder=\"Search/);
  assert.match(markets, /PairFi Native/);
  const header = read("components/site-header.tsx");
  assert.doesNotMatch(header, /href: \"\/discovery\"/);
  assert.match(header, /GlobalSearch/);
  const token = read("app/(public)/tokens/[address]/page.tsx");
  const asset = read("app/(public)/assets/[address]/page.tsx");
  const market = read("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx");
  assert.doesNotMatch(token, /Pair Graph/);
  assert.doesNotMatch(asset, /Pair Graph/);
  assert.doesNotMatch(market, /Pair Graph/);
  assert.doesNotMatch(market, /PairPassport|PAIR PASSPORT/);
  assert.match(market, /Analytics \/ discovery only/);
  assert.match(market, /External Buy\/Sell is disabled/);
  assert.match(read("components/pair-hero.tsx"), /PairFi Native/);
  assert.equal(existsSync(resolve(ROOT, "components/discovery/pair-passport.tsx")), true);
  assert.equal(existsSync(resolve(ROOT, "app/(public)/discovery/assets/[address]/graph/page.tsx")), true);
  assert.equal(existsSync(resolve(ROOT, "lib/discovery/passport.ts")), true);
}

function testSearchAndRouting() {
  const search = read("lib/home/search.ts");
  assert.match(search, /Highest Liquidity|primary/);
  assert.match(search, /mergeDiscoverySearch/);
  const global = read("components/global-search.tsx");
  assert.match(global, /t\.markets/);
  assert.match(global, /Highest Liquidity/);
  const svc = read("lib/data/service.ts");
  assert.match(svc, /mergeDiscoverySearch/);
  assert.match(svc, /discoveredMarkets/);
}

function testApiAndIndexes() {
  assert.equal(existsSync(resolve(ROOT, "app/api/home/markets/route.ts")), true);
  assert.equal(existsSync(resolve(ROOT, "app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route.ts")), true);
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /chainId, lastSwapAt/);
  assert.match(schema, /@@index\(\[poolId\]\)/);
  assert.match(schema, /@@index\(\[poolAddress\]\)/);
  const pkg = read("package.json");
  assert.match(pkg, /validate:home-markets-v1/);
}

function main() {
  testStartBlocksProven();
  testHistoryDoesNotCollideWithLive();
  testPairFiFirstAndTrending();
  testVenueChips();
  testPublicV1Surfaces();
  testSearchAndRouting();
  testApiAndIndexes();
  console.log("validate-home-markets-v1: ok");
}

main();
