import type { NextConfig } from "next";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

const HISTORICAL_46630_FACTORY = "0x9e0b74ac246b2c085420e68e46093de605d30788";

/**
 * Fill NEXT_PUBLIC_*_ADDRESS from contracts/deployments/<chainId>.json.
 * Empty env still reads the artifact. If Vercel still pins the archived 46630 factory, the
 * committed artifact wins so Preview cannot mix historical PFTL addresses into this branch.
 */
function addressesFromDeployment(): Record<string, string> {
  const onVercel = process.env.VERCEL === "1";
  // A sensitive Preview value can arrive as "". Number("") is chain 0, which
  // prerenders /_not-found without a wagmi public client.
  const configuredChain = process.env.NEXT_PUBLIC_CHAIN_ID?.trim();
  const chainId = configuredChain || (onVercel ? "46630" : "31337");
  if (!configuredChain) process.env.NEXT_PUBLIC_CHAIN_ID = chainId;
  if (chainId === "46630") {
    if (!process.env.NEXT_PUBLIC_RPC_URL?.trim()) process.env.NEXT_PUBLIC_RPC_URL = "https://rpc.testnet.chain.robinhood.com";
    if (!process.env.NEXT_PUBLIC_EXPLORER_URL?.trim()) process.env.NEXT_PUBLIC_EXPLORER_URL = "https://explorer.testnet.chain.robinhood.com";
    if (!process.env.NEXT_PUBLIC_CHAIN_NAME?.trim()) process.env.NEXT_PUBLIC_CHAIN_NAME = "Robinhood Chain Testnet";
    if (!process.env.NEXT_PUBLIC_NATIVE_SYMBOL?.trim()) process.env.NEXT_PUBLIC_NATIVE_SYMBOL = "ETH";
  }
  if (onVercel && chainId === "31337") {
    throw new Error(
      "Hosted Vercel builds must not fall back to Anvil 31337. Set NEXT_PUBLIC_CHAIN_ID=46630 on Preview.",
    );
  }
  const file = join(process.cwd(), "contracts", "deployments", `${chainId}.json`);
  if (!existsSync(file)) {
    if (chainId !== "31337") {
      console.error(
        `[pairfi] Missing contracts/deployments/${chainId}.json. ` +
          `The app will not send transactions on this chain until PairFi is deployed there. ` +
          `Local Anvil remains available with NEXT_PUBLIC_CHAIN_ID=31337.`,
      );
    }
    return {};
  }
  const deployment = JSON.parse(readFileSync(file, "utf8")) as Record<string, string | number>;
  if (deployment.chainId != null && String(deployment.chainId) !== chainId) {
    throw new Error(
      `contracts/deployments/${chainId}.json has chainId ${deployment.chainId}, expected ${chainId}. Refusing a mismatched artifact.`,
    );
  }
  const addr = (key: string) => (deployment[key] ? String(deployment[key]) : "");
  const map: Record<string, string> = {
    NEXT_PUBLIC_FACTORY_ADDRESS: addr("factory"),
    NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS: addr("assetRegistry"),
    NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS: addr("pairRegistry"),
    NEXT_PUBLIC_LIQUIDITY_MANAGER_ADDRESS: addr("liquidityManager"),
    NEXT_PUBLIC_FEE_MANAGER_ADDRESS: addr("feeManager"),
    NEXT_PUBLIC_EMERGENCY_MANAGER_ADDRESS: addr("emergencyManager"),
    NEXT_PUBLIC_ACCESS_MANAGER_ADDRESS: addr("accessManager"),
    NEXT_PUBLIC_ORACLE_ADAPTER_ADDRESS: addr("oracleAdapter"),
    NEXT_PUBLIC_TREASURY_ADDRESS: addr("treasury"),
    NEXT_PUBLIC_TOKEN_FACTORY_ADDRESS: addr("tokenFactory"),
    NEXT_PUBLIC_UNISWAP_ROUTER_ADDRESS: addr("uniswapRouter"),
    NEXT_PUBLIC_UNISWAP_FACTORY_ADDRESS: addr("uniswapFactory"),
  };
  const fileFactory = addr("factory").toLowerCase();
  const envFactory = (process.env.NEXT_PUBLIC_FACTORY_ADDRESS ?? "").toLowerCase();
  const useArtifact =
    Boolean(fileFactory) &&
    (!envFactory || envFactory !== fileFactory || envFactory === HISTORICAL_46630_FACTORY);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    if (!value) continue;
    if (useArtifact || !process.env[key]) {
      out[key] = value;
      process.env[key] = value;
    }
  }
  const startBlock = deployment.startBlock;
  if (startBlock != null && String(startBlock).length > 0) {
    process.env.INDEXER_START_BLOCK = String(startBlock);
  }
  return out;
}

const inDocker = process.env.PAIRFI_DOCKER === "1" || process.env.CI === "true";

/**
 * A node_modules symlink into another checkout sits outside Turbopack's project root
 * and panics the build. Widen `turbopack.root` to the common parent only in that case.
 * A real node_modules inside this repo (including Vercel) leaves root unset.
 */
function turbopackRootForLinkedModules(): string | undefined {
  const link = join(process.cwd(), "node_modules");
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(link);
  } catch {
    return undefined;
  }
  if (!stat.isSymbolicLink()) return undefined;
  let realModules: string;
  let repo: string;
  try {
    realModules = realpathSync(link);
    repo = realpathSync(process.cwd());
  } catch {
    return undefined;
  }
  const rel = relative(repo, realModules);
  const outside = rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  if (!outside) return undefined;
  const repoParts = repo.split(sep);
  const moduleParts = realModules.split(sep);
  const common: string[] = [];
  for (let i = 0; i < repoParts.length && i < moduleParts.length; i++) {
    if (repoParts[i] !== moduleParts[i]) break;
    common.push(repoParts[i]);
  }
  if (common.length === 0) return sep;
  if (common.length === 1 && common[0] === "") return sep;
  return common.join(sep);
}

const turbopackRoot = turbopackRootForLinkedModules();

// Client signing cannot read VERCEL. Publish the hosted lock into the browser bundle.
const hostedTradingLockEnv =
  process.env.VERCEL === "1" ? { NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: "true" } : {};
if (hostedTradingLockEnv.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK) {
  process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK = "true";
}

// Next matches outputFileTracingIncludes keys against webpack entry names.
// App routes normalize to `/api/...` and match `/*`. The proxy/middleware
// entry stays `proxy` (later renamed to middleware.js), so `/*` never applies.
const RUNTIME_TRACE_FILES = [
  "./contracts/deployments/46630.json",
  "./contracts/deployments/46630.test-assets.json",
  "./docs/discovery/discovery-writer-fence-v1.sql",
  "./docs/discovery/discovery-writer-commit-fence-v1.sql",
  "./docs/discovery/discovery-writer-commit-fence-v1-production.sql",
  "./docs/discovery/discovery-ingest-staging-v1.sql",
];

const nextConfig: NextConfig = {
  env: { ...addressesFromDeployment(), ...hostedTradingLockEnv },
  // Optional for migration-free verification on machines with limited disk space.
  webpack: process.env.PAIRFI_BUILD_MEMORY_CACHE === "1" ? (config) => {
    config.cache = Object.freeze({ type: "memory" });
    return config;
  } : undefined,
  // Server registry/config reads resolve these paths dynamically. Include the
  // authoritative artifacts in Vercel functions as well as at build time.
  // Discovery SQL is also read from process.cwd() because webpack rewrites
  // import.meta.url to the build-machine path.
  outputFileTracingIncludes: {
    "/*": RUNTIME_TRACE_FILES,
    proxy: RUNTIME_TRACE_FILES,
    middleware: RUNTIME_TRACE_FILES,
    "/_middleware": RUNTIME_TRACE_FILES,
  },
  // Turbopack's persistent FS cache panics on Colima/virtiofs ("Restore of All for task failed").
  experimental: {
    webpackBuildWorker: true,
    turbopackFileSystemCacheForDev: !inDocker,
    turbopackFileSystemCacheForBuild: !inDocker,
  },
  // Preview, Cursor desktop, and most cloud browsers hit 127.0.0.1, while `next dev`
  // treats localhost as the only allowed origin. Without this, /_next chunks 403 and
  // the client never hydrates (empty wallet button, no /api fetches, skeleton home).
  // Cloud Agent preview iframes send Origin/Referer from cursor.com (and
  // 127.0.0.1). Next 16 blocks /_next otherwise (403), so the UI never hydrates.
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "0.0.0.0",
    "172.30.0.2",
    "172.17.0.1",
    "cursor.com",
    "*.cursor.com",
    "**.cursor.com",
    "cursor.sh",
    "*.cursor.sh",
    "**.cursor.sh",
  ],
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-pg", "pg", "ioredis"],
  images: {
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
  ...(turbopackRoot ? { turbopack: { root: turbopackRoot } } : {}),
};

export default nextConfig;
