/**
 * Offline PairFi preview-seed checks.
 * Does not connect to a database, send transactions, or read private keys.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encodeAbiParameters, encodePacked, getAddress, isAddress, keccak256 } from "viem";
import { UNISWAP_V2_FACTORY, UNISWAP_V2_ROUTER, USDG_ROBINHOOD, WETH_ROBINHOOD } from "@/lib/data/config";
import { HISTORICAL_UNIVERSAL_ROUTER_4663, UNISWAP_V4_ROBINHOOD_4663 } from "@/lib/chain/uniswap";
import { classifyGraduationKind } from "@/lib/graduation";
import {
  evaluatePreviewSeedAuthorization,
  evaluatePreviewSeedDatabaseUrl,
  PREVIEW_SEED_ALLOW_ENV,
  PREVIEW_SEED_MODE_ENV,
} from "@/lib/preview/seed-authorization";
import {
  computePreviewPairId,
  PREVIEW_CURVE_PARAMS,
  PREVIEW_DEMO_NOTICE,
  PREVIEW_HOOK,
  PREVIEW_LOCKER,
  PREVIEW_MARKETS,
  PREVIEW_MARKET_LIST,
  PREVIEW_NEUTRAL_METRICS,
  PREVIEW_QUOTE,
  PREVIEW_V2_POOL,
  PREVIEW_V4_FEE,
  PREVIEW_V4_POOL_ID,
  PREVIEW_V4_POOL_KEY,
  PREVIEW_V4_TICK_SPACING,
  previewMarketClassification,
  previewSearchNeedles,
  previewSeedAddresses,
  previewSeedUpsertKeys,
  previewV4RoutingResult,
} from "@/lib/preview/seed-fixtures";
import { resolveWalletNetwork, ROBINHOOD_TESTNET_CHAIN_ID, ROBINHOOD_TESTNET_RPC_URL } from "@/lib/chain/wallet-network";
import { evaluatePreviewLockTrading, evaluateV4TradingEnabled } from "@/lib/data/mode";
import { canExecuteTrade, marketStatusLabel, tradingVenue } from "@/lib/product/graduation";
import { derivePoolId } from "@/lib/trading/v4/pool-key";

const ROOT = process.cwd();
const PFTL = "0x2F44B08BB7e8E661B2Fd3859b19F4625682ba79c";
const PFTL_WETH_46630 = "0x7943e237c7F95DA44E0301572D358911207852Fa";
const FORK_PAIRFI = "0x007Ca052aBB9dCC918428Cc1092071F3318b2200";

const SEED_IMPLEMENTATION_FILES = [
  "lib/preview/seed-authorization.ts",
  "lib/preview/seed-fixtures.ts",
  "prisma/seed.ts",
];

function readRepo(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function testGuardRejectsMissingAuthorization() {
  const denied = [
    {},
    { [PREVIEW_SEED_MODE_ENV]: "demo" },
    { [PREVIEW_SEED_ALLOW_ENV]: "1", [PREVIEW_SEED_MODE_ENV]: "demo" },
    { [PREVIEW_SEED_ALLOW_ENV]: "yes", [PREVIEW_SEED_MODE_ENV]: "demo" },
    { [PREVIEW_SEED_ALLOW_ENV]: "TRUE", [PREVIEW_SEED_MODE_ENV]: "demo" },
    { [PREVIEW_SEED_ALLOW_ENV]: "true" },
  ];
  for (const env of denied) {
    const result = evaluatePreviewSeedAuthorization(env);
    assert.equal(result.ok, false, `expected deny for ${JSON.stringify(env)}`);
  }
}

function testGuardRejectsNonDemoMode() {
  const denied = [
    { [PREVIEW_SEED_ALLOW_ENV]: "true" },
    { [PREVIEW_SEED_ALLOW_ENV]: "true", [PREVIEW_SEED_MODE_ENV]: "" },
    { [PREVIEW_SEED_ALLOW_ENV]: "true", [PREVIEW_SEED_MODE_ENV]: "live" },
    { [PREVIEW_SEED_ALLOW_ENV]: "true", [PREVIEW_SEED_MODE_ENV]: "LIVE" },
    { [PREVIEW_SEED_ALLOW_ENV]: "true", [PREVIEW_SEED_MODE_ENV]: "production" },
  ];
  for (const env of denied) {
    const result = evaluatePreviewSeedAuthorization(env);
    assert.equal(result.ok, false, `expected deny for ${JSON.stringify(env)}`);
  }
}

function testGuardAcceptsExplicitPreviewAndIgnoresNodeEnv() {
  const ok = evaluatePreviewSeedAuthorization({
    [PREVIEW_SEED_ALLOW_ENV]: "true",
    [PREVIEW_SEED_MODE_ENV]: "demo",
    NODE_ENV: "production",
  });
  assert.equal(ok.ok, true);

  const prodVercel = evaluatePreviewSeedAuthorization({
    [PREVIEW_SEED_ALLOW_ENV]: "true",
    [PREVIEW_SEED_MODE_ENV]: "demo",
    VERCEL_ENV: "production",
  });
  assert.equal(prodVercel.ok, false);

  assert.equal(evaluatePreviewSeedDatabaseUrl(undefined).ok, false);
  assert.equal(evaluatePreviewSeedDatabaseUrl("").ok, false);
  assert.equal(evaluatePreviewSeedDatabaseUrl("mysql://localhost/db").ok, false);
  assert.equal(evaluatePreviewSeedDatabaseUrl("postgresql://pairfi:pairfi@localhost:5432/pairfi").ok, true);
}

function testDeterministicIds() {
  const keys = previewSeedUpsertKeys();
  assert.equal(new Set(keys.pairs).size, 3);
  assert.equal(new Set(keys.tokens).size, 3);
  assert.equal(new Set(keys.sidecars).size, 1);
  assert.deepEqual(keys.trades, []);
  assert.deepEqual(keys.holders, []);
  assert.deepEqual(keys.positions, []);
  assert.deepEqual(keys.snapshots, []);

  for (const market of PREVIEW_MARKET_LIST) {
    const again = computePreviewPairId(market.token, PREVIEW_QUOTE.address).toLowerCase();
    assert.equal(market.pairId, again);
    const packed = keccak256(
      encodePacked(["address", "address"], [getAddress(market.token), getAddress(PREVIEW_QUOTE.address)]),
    );
    assert.equal(market.pairId, packed.toLowerCase());
    assert.equal(isAddress(market.token), true);
    assert.equal(isAddress(market.bondingCurve), true);
  }
  assert.equal(PREVIEW_MARKETS.curve.pairId, computePreviewPairId(PREVIEW_MARKETS.curve.token, PREVIEW_QUOTE.address).toLowerCase());
  assert.notEqual(PREVIEW_MARKETS.curve.pairId, PREVIEW_MARKETS.v2.pairId);
  assert.notEqual(PREVIEW_MARKETS.v2.pairId, PREVIEW_MARKETS.v4.pairId);
}

function testV4PoolKeyConsistency() {
  const independent = keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [
        PREVIEW_V4_POOL_KEY.currency0,
        PREVIEW_V4_POOL_KEY.currency1,
        PREVIEW_V4_POOL_KEY.fee,
        PREVIEW_V4_POOL_KEY.tickSpacing,
        PREVIEW_V4_POOL_KEY.hooks,
      ],
    ),
  );
  assert.equal(PREVIEW_V4_POOL_ID, derivePoolId(PREVIEW_V4_POOL_KEY).toLowerCase());
  assert.equal(PREVIEW_V4_POOL_ID, independent.toLowerCase());
  assert.equal(PREVIEW_MARKETS.v4.v4?.poolId, PREVIEW_V4_POOL_ID);
  assert.equal(PREVIEW_V4_POOL_KEY.fee, PREVIEW_V4_FEE);
  assert.equal(PREVIEW_V4_POOL_KEY.tickSpacing, PREVIEW_V4_TICK_SPACING);

  const routing = previewV4RoutingResult();
  assert.equal(routing.ok, true, "V4 PoolKey reconstruction must succeed");
  if (routing.ok) {
    assert.equal(routing.poolId.toLowerCase(), PREVIEW_V4_POOL_ID);
    assert.equal(routing.poolKey.hooks.toLowerCase(), PREVIEW_HOOK);
  }
}

function testClassifications() {
  const curve = previewMarketClassification(PREVIEW_MARKETS.curve);
  const v2 = previewMarketClassification(PREVIEW_MARKETS.v2);
  const v4 = previewMarketClassification(PREVIEW_MARKETS.v4);

  assert.equal(curve.status, "ACTIVE_CURVE");
  assert.equal(curve.graduationKind, "NONE");
  assert.equal(curve.venue, "curve");
  assert.equal(curve.label, "Bonding Curve");
  assert.equal(curve.ammPool, null);
  assert.equal(PREVIEW_MARKETS.curve.v4, null);

  assert.equal(v2.status, "GRADUATED");
  assert.equal(v2.graduationKind, "V2");
  assert.equal(v2.venue, "v2");
  assert.equal(v2.label, "Graduated · V2");
  assert.equal(v2.ammPool, PREVIEW_V2_POOL);
  assert.equal(PREVIEW_MARKETS.v2.v4, null);
  assert.equal(classifyGraduationKind({ ammPool: PREVIEW_MARKETS.v2.ammPool, v4: null }), "V2");

  assert.equal(v4.status, "GRADUATED");
  assert.equal(v4.graduationKind, "V4");
  assert.equal(v4.venue, "v4");
  assert.equal(v4.label, "Graduated · V4");
  assert.equal(v4.ammPool, null);
  assert.ok(PREVIEW_MARKETS.v4.v4);
  assert.equal(marketStatusLabel("GRADUATED", "V4"), "Graduated · V4");
  assert.equal(tradingVenue({ status: "GRADUATED", ammPool: null, v4: PREVIEW_MARKETS.v4.v4 }), "v4");
}

function testNeutralMetricsAndNoFakeHistory() {
  assert.equal(PREVIEW_NEUTRAL_METRICS.volume24hUsd, "0");
  assert.equal(PREVIEW_NEUTRAL_METRICS.volumeTotalUsd, "0");
  assert.equal(PREVIEW_NEUTRAL_METRICS.tradeCount, 0);
  assert.equal(PREVIEW_NEUTRAL_METRICS.holderCount, 0);
  assert.equal(PREVIEW_CURVE_PARAMS.realQuoteReserve, "0");
  assert.equal(PREVIEW_CURVE_PARAMS.tokensSold, "0");
  const keys = previewSeedUpsertKeys();
  assert.equal(keys.trades.length, 0);
  assert.equal(keys.holders.length, 0);
  assert.equal(keys.positions.length, 0);
  assert.equal(keys.snapshots.length, 0);
}

function collectForbiddenAddresses(): string[] {
  const artifact = JSON.parse(readRepo("contracts/deployments/46630.json")) as Record<string, unknown>;
  const fromArtifact = Object.values(artifact).filter(
    (value): value is string => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value),
  );
  const infra = [
    UNISWAP_V4_ROBINHOOD_4663.universalRouter,
    UNISWAP_V4_ROBINHOOD_4663.permit2,
    UNISWAP_V4_ROBINHOOD_4663.poolManager,
    UNISWAP_V4_ROBINHOOD_4663.quoter,
    UNISWAP_V4_ROBINHOOD_4663.stateView,
    UNISWAP_V4_ROBINHOOD_4663.weth,
    HISTORICAL_UNIVERSAL_ROUTER_4663,
    UNISWAP_V2_FACTORY,
    UNISWAP_V2_ROUTER,
    WETH_ROBINHOOD,
    USDG_ROBINHOOD,
    PFTL,
    PFTL_WETH_46630,
    FORK_PAIRFI,
  ];
  return [...fromArtifact, ...infra].map((value) => value.toLowerCase());
}

function testNoForbiddenAddresses() {
  const forbidden = new Set(collectForbiddenAddresses());
  const seeded = previewSeedAddresses();
  assert.ok(seeded.length >= 10);
  for (const address of seeded) {
    assert.equal(isAddress(address), true, address);
    assert.equal(forbidden.has(address.toLowerCase()), false, `seeded address collides: ${address}`);
    assert.doesNotMatch(address, /pftl/i);
  }
  for (const market of PREVIEW_MARKET_LIST) {
    assert.doesNotMatch(market.name, /PFTL/i);
    assert.doesNotMatch(market.symbol, /PFTL/i);
    assert.match(market.name, /Preview/);
  }
  assert.match(PREVIEW_QUOTE.name, /Preview Demo/);
  assert.match(PREVIEW_DEMO_NOTICE, /PREVIEW DEMO ONLY/);
  assert.notEqual(PREVIEW_HOOK, PREVIEW_LOCKER);
}

function testIdempotencyLogic() {
  const first = previewSeedUpsertKeys();
  const second = previewSeedUpsertKeys();
  assert.deepEqual(first, second);
  assert.equal(first.pairs.length, new Set(first.pairs).size);
  assert.equal(first.tokens.length, new Set(first.tokens).size);
  assert.equal(first.sidecars.length, new Set(first.sidecars).size);

  const seedSrc = readRepo("prisma/seed.ts");
  assert.match(seedSrc, /upsert\(/);
  assert.doesNotMatch(seedSrc, /deleteMany|\$executeRawUnsafe|migrate reset|force-reset|drop table/i);
  assert.doesNotMatch(seedSrc, /\bTRUNCATE\b/);
  assert.doesNotMatch(seedSrc, /createMany\(\{/);
  assert.match(seedSrc, /assertPreviewSeedAuthorized\(\)/);
  const guardPos = seedSrc.indexOf("assertPreviewSeedAuthorized()");
  const dbPos = seedSrc.indexOf("@/lib/db");
  assert.ok(guardPos >= 0 && dbPos > guardPos, "guard must run before Prisma client import");
}

function testNoTradingBypass() {
  for (const rel of SEED_IMPLEMENTATION_FILES) {
    const src = readRepo(rel);
    assert.doesNotMatch(src, /PAIRFI_ENABLE_V4_TRADING\s*=\s*["']?true/);
    assert.doesNotMatch(src, /PAIRFI_PREVIEW_LOCK_TRADING\s*=\s*["']?false/);
    assert.doesNotMatch(src, /process\.env\.PRIVATE_KEY/);
    assert.doesNotMatch(src, /impersonateAccount|walletClient\.send/);
    assert.doesNotMatch(src, /writeContract/);
    assert.doesNotMatch(src, /sendTransaction/);
  }
  assert.equal(canExecuteTrade("v4", true, "GRADUATED", { v4TradingEnabled: true }), false);
  assert.equal(canExecuteTrade("v4", false, "GRADUATED", { v4TradingEnabled: false }), false);
  assert.equal(canExecuteTrade("curve", true, "ACTIVE_CURVE"), false);
}

function testSearchNeedles() {
  const needles = previewSearchNeedles();
  assert.ok(needles.includes("PVC"));
  assert.ok(needles.includes("PV2"));
  assert.ok(needles.includes("PV4"));
  assert.ok(needles.includes("PairFi Preview Curve"));
  assert.ok(needles.includes(PREVIEW_MARKETS.v4.pairId));
}

function testPackageScriptsAndPrismaConfig() {
  const pkg = JSON.parse(readRepo("package.json")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts["preview:seed"], "tsx prisma/seed.ts");
  assert.equal(pkg.scripts["validate:preview-seed"], "tsx scripts/validate-preview-seed.ts");
  assert.doesNotMatch(pkg.scripts["preview:seed"], /PAIRFI_ALLOW_PREVIEW_SEED=true/);
  assert.doesNotMatch(JSON.stringify(pkg.scripts), /postinstall.*seed/i);
  assert.doesNotMatch(pkg.scripts.build ?? "", /seed/);
  assert.doesNotMatch(pkg.scripts["db:generate"] ?? "", /seed/);

  const prismaCfg = readRepo("prisma.config.ts");
  assert.match(prismaCfg, /seed:\s*"tsx prisma\/seed\.ts"/);
  assert.ok(existsSync(join(ROOT, "prisma/seed.ts")));
}

function testHostedPreviewWalletUsesTestnetAndStaysLocked() {
  const hosted = resolveWalletNetwork({
    VERCEL_ENV: "preview",
    NEXT_PUBLIC_CHAIN_ID: "31337",
    NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545",
  });
  assert.equal(hosted.chainId, ROBINHOOD_TESTNET_CHAIN_ID);
  assert.equal(hosted.rpcUrl, ROBINHOOD_TESTNET_RPC_URL);
  assert.notEqual(hosted.chainId, 31337);
  assert.doesNotMatch(hosted.rpcUrl, /localhost|127\.0\.0\.1/i);

  const local = resolveWalletNetwork({ NEXT_PUBLIC_CHAIN_ID: "31337" });
  assert.equal(local.chainId, 31337);

  assert.equal(evaluatePreviewLockTrading({ VERCEL_ENV: "preview" }), true);
  assert.equal(evaluateV4TradingEnabled({ VERCEL_ENV: "preview" }), false);
  assert.equal(canExecuteTrade("curve", true, "ACTIVE_CURVE"), false);
  assert.equal(canExecuteTrade("v4", true, "GRADUATED", { v4TradingEnabled: true }), false);

  const artifact = JSON.parse(readRepo("contracts/deployments/46630.json")) as { chainId: number; factory: string };
  assert.equal(artifact.chainId, 46630);
  assert.equal(artifact.factory, "0x9E0b74AC246B2C085420e68E46093DE605D30788");
  assert.equal(PFTL, "0x2F44B08BB7e8E661B2Fd3859b19F4625682ba79c");
}

function testQuoteDecimals() {
  assert.equal(PREVIEW_QUOTE.decimals, 18);
  assert.notEqual(PREVIEW_QUOTE.decimals, 6);
  assert.equal(PREVIEW_QUOTE.address.toLowerCase() === USDG_ROBINHOOD.toLowerCase(), false);
}

function main() {
  testGuardRejectsMissingAuthorization();
  testGuardRejectsNonDemoMode();
  testGuardAcceptsExplicitPreviewAndIgnoresNodeEnv();
  testDeterministicIds();
  testV4PoolKeyConsistency();
  testClassifications();
  testNeutralMetricsAndNoFakeHistory();
  testNoForbiddenAddresses();
  testIdempotencyLogic();
  testNoTradingBypass();
  testSearchNeedles();
  testPackageScriptsAndPrismaConfig();
  testQuoteDecimals();
  testHostedPreviewWalletUsesTestnetAndStaysLocked();
  console.log("validate-preview-seed: ok");
}

main();
