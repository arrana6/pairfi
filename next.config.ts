import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyHostedWalletNetwork, hostedWalletPublicEnv, resolveWalletNetwork } from "./lib/chain/wallet-network";

// Hosted Vercel Preview/Production must inline Robinhood testnet 46630 before
// Next bakes NEXT_PUBLIC_* into the client. Do this before reading deployments.
applyHostedWalletNetwork(process.env);

/**
 * When NEXT_PUBLIC_*_ADDRESS variables are empty, fill them from the Foundry deployment artifact for the
 * configured chain (contracts/deployments/<chainId>.json). Explicit env values always win, so production
 * deployments can be configured entirely through environment variables.
 */
function addressesFromDeployment(): Record<string, string> {
  const chainId = String(resolveWalletNetwork(process.env).chainId);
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
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    if (!process.env[key] && value) out[key] = value;
  }
  return out;
}

const inDocker = process.env.PAIRFI_DOCKER === "1" || process.env.CI === "true";

const nextConfig: NextConfig = {
  env: {
    ...addressesFromDeployment(),
    ...hostedWalletPublicEnv(process.env),
  },
  // Turbopack's persistent FS cache panics on Colima/virtiofs ("Restore of All for task failed").
  experimental: {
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
};

export default nextConfig;
