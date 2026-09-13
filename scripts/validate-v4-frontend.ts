/**
 * Offline V4 frontend graduation-state checks.
 * Does not connect to a database, send transactions, or read private keys.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl } from "@/lib/chain/config";
import {
  applyHostedWalletNetwork,
  hostedWalletPublicEnv,
  isLocalhostRpc,
  LOCAL_ANVIL_RPC_URL,
  LOCAL_CHAIN_ID,
  resolveWalletNetwork,
  ROBINHOOD_TESTNET_CHAIN_ID,
  ROBINHOOD_TESTNET_EXPLORER_URL,
  ROBINHOOD_TESTNET_RPC_URL,
} from "@/lib/chain/wallet-network";
import { evaluatePreviewLockTrading, evaluateV4TradingEnabled } from "@/lib/data/mode";
import { classifyGraduationKind } from "@/lib/graduation";
import {
  FRONTEND_STATE_FIXTURES,
  IDENTITY_LABELS,
  adminPoolKindLabel,
  afterGraduationFeeCopy,
  canExecuteTrade,
  formatV4FeeTier,
  formatV4TickSpacing,
  graduationArchitectureLabel,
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
  assert.equal(canExecuteTrade("v4", true, "GRADUATED", { v4TradingEnabled: true }), false);
}

function testV4FlagOnStillRespectsStatus() {
  assert.equal(canExecuteTrade("v4", false, "GRADUATED", { v4TradingEnabled: true }), true);
  assert.equal(canExecuteTrade("v4", false, "PAUSED", { v4TradingEnabled: true }), false);
  assert.equal(canExecuteTrade("v4", false, "DEPRECATED", { v4TradingEnabled: true }), false);
  assert.equal(canExecuteTrade("v4", false, "GRADUATED", { v4TradingEnabled: false }), false);
  assert.equal(canExecuteTrade("curve", false, "ACTIVE_CURVE", { v4TradingEnabled: true }), true);
  assert.equal(canExecuteTrade("v2", false, "GRADUATED", { v4TradingEnabled: true }), true);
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

function testV4VenueSurvivesPauseAndDeprecation() {
  const graduated = FRONTEND_STATE_FIXTURES.V4_GRADUATED;
  const paused = FRONTEND_STATE_FIXTURES.V4_PAUSED;
  const deprecated = FRONTEND_STATE_FIXTURES.V4_DEPRECATED;
  assert.equal(tradingVenue(graduated), "v4");
  assert.equal(tradingVenue(paused), "v4");
  assert.equal(tradingVenue(deprecated), "v4");
  assert.equal(isV4Graduated(paused), true);
  assert.equal(isV4Graduated(deprecated), true);
  assert.notEqual(tradingVenue(paused), "curve");
  assert.notEqual(tradingVenue(paused), "v2");
  assert.notEqual(tradingVenue(deprecated), "curve");
  assert.notEqual(tradingVenue(deprecated), "v2");
}

function testV4PausedDeprecatedCannotExecute() {
  const paused = FRONTEND_STATE_FIXTURES.V4_PAUSED;
  const deprecated = FRONTEND_STATE_FIXTURES.V4_DEPRECATED;
  assert.equal(canExecuteTrade(tradingVenue(paused), false, paused.status), false);
  assert.equal(canExecuteTrade(tradingVenue(deprecated), false, deprecated.status), false);
  assert.equal(canExecuteTrade("v4", false, "GRADUATED"), false);
  assert.equal(tradeExecutionSpender(tradingVenue(paused), CURVE, ROUTER), null);
  assert.equal(tradeExecutionSpender(tradingVenue(deprecated), CURVE, ROUTER), null);
}

function testOptionalTickSpacingNeverUndefined() {
  const minimal = FRONTEND_STATE_FIXTURES.V4_GRADUATED_MINIMAL;
  assert.equal(formatV4TickSpacing(minimal.v4 && "tickSpacing" in minimal.v4 ? (minimal.v4 as { tickSpacing?: number }).tickSpacing : undefined), "—");
  assert.equal(formatV4TickSpacing(undefined), "—");
  assert.equal(formatV4TickSpacing(null), "—");
  assert.equal(formatV4TickSpacing(Number.NaN), "—");
  assert.equal(formatV4TickSpacing(60), "60");
  assert.notEqual(formatV4TickSpacing(undefined), "undefined");
  assert.notEqual(formatV4TickSpacing(undefined), "null");
  assert.notEqual(formatV4TickSpacing(undefined), "0");
  const pairPage = readFileSync(join(ROOT, "app/(public)/pairs/[pairId]/page.tsx"), "utf8");
  assert.match(pairPage, /formatV4TickSpacing\(v4\?\.tickSpacing\)/);
  assert.doesNotMatch(pairPage, /String\(v4\.tickSpacing\)/);
}

function testUnknownKindDoesNotDefaultToV2() {
  const unknown = { status: "GRADUATED" as const, graduationKind: "NONE" as const, ammPool: null, v4: null };
  assert.equal(tradingVenue(unknown), "none");
  assert.equal(isV2Graduated(unknown), false);
  assert.equal(isV4Graduated(unknown), false);
  assert.equal(adminPoolKindLabel(unknown), "—");
  assert.notEqual(adminPoolKindLabel(unknown), "Uniswap V2");
}

function testV4PartialSidecarFeeCopy() {
  const partial = FRONTEND_STATE_FIXTURES.V4_GRADUATED_MINIMAL;
  const copy = afterGraduationFeeCopy(partial);
  assert.equal(copy.label, "V4 pool fee");
  assert.match(copy.value, /stays in-pool/);
  assert.notEqual(copy.label, "V2 LP fee (after graduation)");
  assert.equal(afterGraduationFeeCopy(FRONTEND_STATE_FIXTURES.V2_GRADUATED).label, "V2 LP fee (after graduation)");
  assert.equal(afterGraduationFeeCopy(FRONTEND_STATE_FIXTURES.ACTIVE_CURVE).label, "V2 LP fee (after graduation)");
}

function testActiveCurveNotReclassifiedByStraySidecar() {
  const stray = {
    status: "ACTIVE_CURVE" as const,
    graduationKind: "NONE" as const,
    ammPool: null,
    v4: { poolId: POOL_ID },
  };
  assert.equal(tradingVenue(stray), "curve");
  assert.equal(isV4Graduated(stray), false);
  assert.equal(canExecuteTrade(tradingVenue(stray), false, stray.status), true);
}

function testPausedV4BadgeKeepsArchitecture() {
  assert.equal(graduationArchitectureLabel("V4"), "Graduated · V4");
  assert.equal(marketStatusLabel("PAUSED", "V4"), "");
  assert.notEqual(marketStatusLabel("PAUSED", "V4"), "Bonding Curve");
}

function testTradingPanelSourceHasNoV4Execution() {
  const src = readFileSync(join(ROOT, "components/trading-panel.tsx"), "utf8");
  assert.match(src, /if \(onV4 && !showV4Trading\)/);
  assert.match(src, /canExecuteTrade\(venue, previewLocked, m\.status, \{ v4TradingEnabled: v4Enabled \}\)/);
  assert.match(src, /tradeExecutionSpender\(venue, curve, router, permit2\)/);
  assert.match(src, /Public PairFi V4 trading is not enabled/);
  assert.match(src, /from "@\/lib\/trading\/v4"/);
  assert.match(src, /buildExactInputSwap/);
  assert.doesNotMatch(src, /Approve router/i);
  const v4Start = src.indexOf("if (onV4 && !showV4Trading)");
  const v4End = src.indexOf('if (m.status === "GRADUATED" && !onAmm && !onV4)');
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

const PFTL = "0x2F44B08BB7e8E661B2Fd3859b19F4625682ba79c";
const EXPECTED_46630 = {
  chainId: 46630,
  network: "robinhood-testnet",
  factory: "0x9E0b74AC246B2C085420e68E46093DE605D30788",
  assetRegistry: "0xcDB16aB270FED35313e4F6062B286ceb358756e4",
  pairRegistry: "0x66030619BF0D926988D1BC86E8d1738b7a640496",
  startBlock: 117532841,
};

function testHostedPreviewNeverSelectsAnvil() {
  const hostedEnvs = [
    { VERCEL_ENV: "preview" },
    { VERCEL: "1", VERCEL_ENV: "preview" },
    { VERCEL: "1" },
    { VERCEL_ENV: "production" },
    { VERCEL_ENV: "preview", NEXT_PUBLIC_CHAIN_ID: "31337", NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545" },
    { VERCEL: "1", VERCEL_ENV: "preview", NEXT_PUBLIC_CHAIN_ID: "31337", NEXT_PUBLIC_RPC_URL: "http://localhost:8545" },
    { VERCEL_ENV: "preview", NEXT_PUBLIC_CHAIN_ID: "4663" },
    { NEXT_PUBLIC_PAIRFI_HOSTED_WALLET: "1", NEXT_PUBLIC_CHAIN_ID: "31337", NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545" },
  ];
  const fromHostname = resolveWalletNetwork(
    { NEXT_PUBLIC_CHAIN_ID: "31337", NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545" },
    "pairfi-git-release-v4-preview-rc1-me-deb8.vercel.app",
  );
  assert.equal(fromHostname.chainId, ROBINHOOD_TESTNET_CHAIN_ID);
  assert.equal(fromHostname.rpcUrl, ROBINHOOD_TESTNET_RPC_URL);
  assert.equal(fromHostname.local, false);

  const localHost = resolveWalletNetwork({ NEXT_PUBLIC_CHAIN_ID: "31337" }, "127.0.0.1");
  assert.equal(localHost.chainId, LOCAL_CHAIN_ID);
  for (const env of hostedEnvs) {
    const network = resolveWalletNetwork(env);
    assert.equal(network.chainId, ROBINHOOD_TESTNET_CHAIN_ID, `hosted env selected ${network.chainId}: ${JSON.stringify(env)}`);
    assert.notEqual(network.chainId, LOCAL_CHAIN_ID);
    assert.equal(network.local, false);
    assert.equal(isLocalhostRpc(network.rpcUrl), false, network.rpcUrl);
    assert.doesNotMatch(network.rpcUrl, /localhost|127\.0\.0\.1|0\.0\.0\.0|anvil/i);
    assert.equal(network.rpcUrl, ROBINHOOD_TESTNET_RPC_URL);
    assert.equal(network.name, "Robinhood Chain Testnet");
    assert.equal(network.explorerUrl, ROBINHOOD_TESTNET_EXPLORER_URL);

    const publicEnv = hostedWalletPublicEnv(env);
    assert.equal(publicEnv.NEXT_PUBLIC_CHAIN_ID, "46630");
    assert.equal(publicEnv.NEXT_PUBLIC_PAIRFI_HOSTED_WALLET, "1");
    assert.equal(publicEnv.NEXT_PUBLIC_RPC_URL, ROBINHOOD_TESTNET_RPC_URL);
    assert.doesNotMatch(JSON.stringify(publicEnv), /31337/);
    assert.doesNotMatch(JSON.stringify(publicEnv), /localhost|127\.0\.0\.1/i);
  }
}

function testLocalDevelopmentCanStillUseAnvil() {
  const unset = resolveWalletNetwork({});
  assert.equal(unset.chainId, LOCAL_CHAIN_ID);
  assert.equal(unset.local, true);
  assert.equal(unset.rpcUrl, LOCAL_ANVIL_RPC_URL);
  assert.equal(unset.name, "Local Anvil");

  const explicit = resolveWalletNetwork({
    NEXT_PUBLIC_CHAIN_ID: "31337",
    NEXT_PUBLIC_CHAIN_NAME: "Local Anvil",
    NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545",
  });
  assert.equal(explicit.chainId, LOCAL_CHAIN_ID);
  assert.equal(explicit.local, true);
  assert.equal(explicit.rpcUrl, "http://127.0.0.1:8545");

  const vercelDev = resolveWalletNetwork({
    VERCEL: "1",
    VERCEL_ENV: "development",
    NEXT_PUBLIC_CHAIN_ID: "31337",
    NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545",
  });
  assert.equal(vercelDev.chainId, LOCAL_CHAIN_ID);
  assert.equal(vercelDev.local, true);

  const docker = readFileSync(join(ROOT, "docker-compose.yml"), "utf8");
  assert.match(docker, /NEXT_PUBLIC_CHAIN_ID:\s*"31337"/);
}

function testHostedPreviewLockAndV4StayClosed() {
  assert.equal(evaluatePreviewLockTrading({ VERCEL_ENV: "preview" }), true);
  assert.equal(evaluatePreviewLockTrading({ VERCEL_ENV: "preview", PAIRFI_PREVIEW_LOCK_TRADING: "false" }), true);
  assert.equal(evaluatePreviewLockTrading({ PAIRFI_PREVIEW_LOCK_TRADING: "true" }), true);
  assert.equal(evaluatePreviewLockTrading({ PAIRFI_PREVIEW_LOCK_TRADING: "false" }), false);
  assert.equal(evaluatePreviewLockTrading({}), false);

  assert.equal(evaluateV4TradingEnabled({ VERCEL_ENV: "preview" }), false);
  assert.equal(evaluateV4TradingEnabled({ VERCEL_ENV: "preview", PAIRFI_ENABLE_V4_TRADING: "true" }), false);
  assert.equal(evaluateV4TradingEnabled({ PAIRFI_ENABLE_V4_TRADING: "false" }), false);
  assert.equal(evaluateV4TradingEnabled({}), false);

  assert.equal(canExecuteTrade("curve", evaluatePreviewLockTrading({ VERCEL_ENV: "preview" }), "ACTIVE_CURVE"), false);
  assert.equal(canExecuteTrade("v2", evaluatePreviewLockTrading({ VERCEL_ENV: "preview" }), "GRADUATED"), false);
  assert.equal(
    canExecuteTrade("v4", evaluatePreviewLockTrading({ VERCEL_ENV: "preview" }), "GRADUATED", {
      v4TradingEnabled: evaluateV4TradingEnabled({ VERCEL_ENV: "preview", PAIRFI_ENABLE_V4_TRADING: "true" }),
    }),
    false,
  );
}

function test46630ArtifactAndPftlUnchanged() {
  const artifact = JSON.parse(readFileSync(join(ROOT, "contracts/deployments/46630.json"), "utf8")) as Record<string, unknown>;
  assert.equal(artifact.chainId, EXPECTED_46630.chainId);
  assert.equal(artifact.network, EXPECTED_46630.network);
  assert.equal(artifact.factory, EXPECTED_46630.factory);
  assert.equal(artifact.assetRegistry, EXPECTED_46630.assetRegistry);
  assert.equal(artifact.pairRegistry, EXPECTED_46630.pairRegistry);
  assert.equal(artifact.startBlock, EXPECTED_46630.startBlock);
  assert.equal("v4LiquidityManager" in artifact, false);
  assert.equal(existsSync(join(ROOT, "contracts/deployments/4663.json")), false);
  assert.doesNotMatch(JSON.stringify(artifact), new RegExp(PFTL, "i"));
  assert.equal(PFTL, "0x2F44B08BB7e8E661B2Fd3859b19F4625682ba79c");
}

function testHostedWalletWiring() {
  const nextConfig = readFileSync(join(ROOT, "next.config.ts"), "utf8");
  assert.match(nextConfig, /applyHostedWalletNetwork\(process\.env\)/);
  assert.match(nextConfig, /hostedWalletPublicEnv\(process\.env\)/);
  assert.match(nextConfig, /resolveWalletNetwork\(process\.env\)\.chainId/);

  const chainConfig = readFileSync(join(ROOT, "lib/chain/config.ts"), "utf8");
  assert.match(chainConfig, /readWalletNetworkEnv\(\)/);
  assert.match(chainConfig, /browserHostname\(\)/);
  assert.doesNotMatch(chainConfig, /resolveWalletNetwork\(process\.env\)/);

  const providers = readFileSync(join(ROOT, "components/providers.tsx"), "utf8");
  assert.match(providers, /initialChain=\{activeChain\}/);

  const wagmi = readFileSync(join(ROOT, "lib/wagmi.ts"), "utf8");
  assert.match(wagmi, /chains: \[activeChain\]/);
  assert.match(wagmi, /transports: \{ \[activeChain\.id\]: http\(activeChain\.rpcUrls\.default\.http\[0\]\) \}/);

  const mutated = applyHostedWalletNetwork({
    VERCEL_ENV: "preview",
    NEXT_PUBLIC_CHAIN_ID: "31337",
    NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8545",
  });
  assert.equal(mutated.NEXT_PUBLIC_CHAIN_ID, "46630");
  assert.equal(mutated.NEXT_PUBLIC_RPC_URL, ROBINHOOD_TESTNET_RPC_URL);
  assert.equal(isLocalhostRpc(mutated.NEXT_PUBLIC_RPC_URL), false);
}

function testRoutingBoundaryDoc() {
  const doc = readFileSync(join(ROOT, "docs/v4-frontend-integration.md"), "utf8");
  for (const line of [
    "V4 FRONTEND DISPLAY: IMPLEMENTED",
    "V4 GRADUATION DATA: IMPLEMENTED",
    "V4 SWAP ROUTING CODE: IMPLEMENTED",
    "V4 SWAP INDEXING: IMPLEMENTED",
    "PUBLIC PAIRFI 4663 V4 TRADING: NOT ENABLED",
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
  testV4FlagOnStillRespectsStatus();
  testGraduatedWithoutAmmPoolIsNotBroken();
  testMissingOptionalV4Data();
  testPoolIdIsNotAnExplorerAddress();
  testIdentityLabels();
  testSearchLabels();
  testFeeTier();
  testV4VenueSurvivesPauseAndDeprecation();
  testV4PausedDeprecatedCannotExecute();
  testOptionalTickSpacingNeverUndefined();
  testUnknownKindDoesNotDefaultToV2();
  testV4PartialSidecarFeeCopy();
  testActiveCurveNotReclassifiedByStraySidecar();
  testPausedV4BadgeKeepsArchitecture();
  testTradingPanelSourceHasNoV4Execution();
  testExplorerLinkNeverAddressesBytes32();
  testNoLocalForkPairFiAddresses();
  testHostedPreviewNeverSelectsAnvil();
  testLocalDevelopmentCanStillUseAnvil();
  testHostedPreviewLockAndV4StayClosed();
  test46630ArtifactAndPftlUnchanged();
  testHostedWalletWiring();
  testRoutingBoundaryDoc();
  console.log("validate-v4-frontend: ok");
}

main();
