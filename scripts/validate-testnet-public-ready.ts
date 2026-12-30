/**
 * Offline checks for DEXOMO public-ready testnet (46630) product posture.
 * Does not send transactions or read private keys.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function testHostedNetworkIs46630() {
  const env = read(".env.example");
  assert.match(env, /NEXT_PUBLIC_CHAIN_ID=46630/);
  assert.match(env, /Robinhood Chain Testnet/);
  assert.match(env, /PAIRFI_PREVIEW_LOCK_TRADING=false/);
  assert.match(env, /PAIRFI_ENABLE_V4_TRADING=false/);
  assert.doesNotMatch(env.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n"), /NEXT_PUBLIC_CHAIN_ID=31337/);
}

function testNoPrivatePreviewOnTestnetBanner() {
  const header = read("components/site-header.tsx");
  assert.match(header, /DEXOMO TESTNET BETA/);
  assert.match(header, /Test assets only/);
  const bannerBlock = header.slice(header.indexOf("isTestnet"), header.indexOf("liveData"));
  assert.doesNotMatch(bannerBlock, /PRIVATE PREVIEW/);
}

function testLaunchAndPrimaryAreFree() {
  const factory = read("contracts/src/core/PairFiFactory.sol");
  assert.match(factory, /Primary launch is FREE/);
  assert.match(factory, /secondaryMinSeedBps = 500/);
  assert.match(factory, /secondaryMinGraduationUsd = 5_000 ether/);
  assert.match(factory, /function setSecondaryMinSeedBps\(uint16 bps\) external onlyRole\(SUPER_ADMIN_ROLE\)/);
  assert.match(factory, /function setSecondaryMinGraduationUsd\(uint256 usd\) external onlyRole\(SUPER_ADMIN_ROLE\)/);
  const deploy = read("contracts/script/Deploy.s.sol");
  assert.match(deploy, /new FeeManager\(a\.accessManager, 30, 95, 0, 1 ether\)/);
  const fees = read("contracts/src/fees/FeeManager.sol");
  assert.match(fees, /MAX_TRADING_FEE_BPS = 300/);
  assert.match(fees, /MAX_LAUNCH_FEE = 0\.5 ether/);
  assert.match(fees, /MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD = 10_000 ether/);
}

function testTreasuryIsContract() {
  const treasury = read("contracts/src/fees/TreasuryManager.sol");
  assert.match(treasury, /onlyRole\(accessManager\.TREASURY_MANAGER_ROLE\(\)\)/);
  assert.match(treasury, /destinationAllowlistEnabled/);
  assert.doesNotMatch(treasury, /private key/i);
}

function testAdminRolesUnbounded() {
  const access = read("contracts/src/security/ProtocolAccessManager.sol");
  assert.match(access, /AccessControlEnumerable/);
  const rolesUi = read("app/admin/roles/page.tsx");
  assert.match(rolesUi, /grantRole/);
  assert.match(rolesUi, /revokeRole/);
  assert.match(rolesUi, /not fixed/i);
}

function testPublicCategoriesHaveNoInternalSuffixes() {
  const page = read("app/(public)/categories/page.tsx");
  assert.doesNotMatch(page, />Registry</);
  assert.doesNotMatch(page, />Theme</);
  assert.match(page, /DISCOVERY_CATEGORIES/);
  const catalog = read("lib/product/catalog.ts");
  for (const label of ["Crypto", "Stablecoins", "Stock Tokens", "Commodities", "ETFs", "RWAs", "AI", "Memes", "Politics", "Sports", "Other"]) {
    assert.match(catalog, new RegExp(`label: "${label}"`));
  }
}

function testV4ExecutionOffByDefault() {
  const mode = read("lib/data/mode.ts");
  assert.match(mode, /v4TradingEnabled/);
  assert.match(mode, /PAIRFI_ENABLE_V4_TRADING/);
}

function testRedeployGuardPresent() {
  const deploy = read("contracts/script/Deploy.s.sol");
  assert.match(deploy, /PAIRFI_I_INTEND_TO_REDEPLOY_46630/);
  assert.match(deploy, /assertMainnetDeployBlocked/);
}

function testArtifactIs46630() {
  const file = join(ROOT, "contracts/deployments/46630.json");
  assert.equal(existsSync(file), true);
  const art = JSON.parse(readFileSync(file, "utf8")) as {
    chainId: number;
    factory: string;
    startBlock: number;
    assetRegistry: string;
    pairRegistry: string;
    feeManager: string;
    treasury: string;
    emergencyManager: string;
    tokenFactory: string;
    curveFactory: string;
    liquidityManager: string;
    oracleAdapter: string;
    accessManager: string;
    graduationMode: string;
  };
  assert.equal(art.chainId, 46630);
  assert.equal(art.startBlock, 119872450);
  assert.equal(art.factory.toLowerCase(), "0x16e0362187c31a35eed7d46c41c0b66adc3ebf49");
  assert.equal(art.graduationMode, "V2_LEGACY_TEST");
  for (const key of [
    "accessManager",
    "assetRegistry",
    "oracleAdapter",
    "emergencyManager",
    "pairRegistry",
    "feeManager",
    "treasury",
    "tokenFactory",
    "curveFactory",
    "liquidityManager",
  ] as const) {
    assert.match(art[key], /^0x[0-9a-fA-F]{40}$/);
    assert.notEqual(art[key].toLowerCase(), "0x9e0b74ac246b2c085420e68e46093de605d30788");
  }
}

function testHistoricalArtifactPreserved() {
  const archive = join(ROOT, "contracts/deployments/archive/46630-legacy-117532841.json");
  assert.equal(existsSync(archive), true);
  const art = JSON.parse(readFileSync(archive, "utf8")) as { chainId: number; factory: string; startBlock: number };
  assert.equal(art.chainId, 46630);
  assert.equal(art.startBlock, 117532841);
  assert.equal(art.factory.toLowerCase(), "0x9e0b74ac246b2c085420e68e46093de605d30788");
}

function testArtifactOverridesHistoricalFactory() {
  const nextConfig = read("next.config.ts");
  assert.match(nextConfig, /HISTORICAL_46630_FACTORY/);
  assert.match(nextConfig, /0x9e0b74ac246b2c085420e68e46093de605d30788/);
  assert.match(nextConfig, /useArtifact/);
  assert.match(nextConfig, /process\.env\[key\] = value/);
  assert.match(nextConfig, /VERCEL === "1"/);
  assert.match(nextConfig, /chainId === "31337"/);
  const server = read("lib/chain/deployment.server.ts");
  assert.match(server, /HISTORICAL_46630_FACTORY/);
  assert.match(server, /useFile/);
  const migrate = read("scripts/hosted-migrate.mjs");
  assert.match(migrate, /prisma migrate deploy/);
  assert.doesNotMatch(migrate, /prisma migrate reset/);
  assert.doesNotMatch(migrate, /db push --force-reset/);
  assert.doesNotMatch(migrate, /DROP DATABASE/);
}

function testDryRunDoesNotReplaceActiveManifest() {
  const deploy = read("contracts/script/Deploy.s.sol");
  assert.match(deploy, /PAIRFI_DEPLOY_DRY_RUN/);
  assert.match(deploy, /\.dry-run\.json/);
  assert.match(deploy, /_archiveExistingManifest/);
}

function main() {
  testHostedNetworkIs46630();
  testNoPrivatePreviewOnTestnetBanner();
  testLaunchAndPrimaryAreFree();
  testTreasuryIsContract();
  testAdminRolesUnbounded();
  testPublicCategoriesHaveNoInternalSuffixes();
  testV4ExecutionOffByDefault();
  testRedeployGuardPresent();
  testArtifactIs46630();
  testHistoricalArtifactPreserved();
  testArtifactOverridesHistoricalFactory();
  testDryRunDoesNotReplaceActiveManifest();
  console.log("validate:testnet-public-ready ok");
}

main();
