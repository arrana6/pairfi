import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * When NEXT_PUBLIC_*_ADDRESS variables are empty, fill them from the Foundry deployment artifact for the
 * configured chain (contracts/deployments/<chainId>.json). Explicit env values always win, so production
 * deployments can be configured entirely through environment variables.
 */
function addressesFromDeployment(): Record<string, string> {
  const chainId = process.env.NEXT_PUBLIC_CHAIN_ID ?? "31337";
  const file = join(process.cwd(), "contracts", "deployments", `${chainId}.json`);
  if (!existsSync(file)) return {};
  const deployment = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  const map: Record<string, string> = {
    NEXT_PUBLIC_FACTORY_ADDRESS: deployment.factory,
    NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS: deployment.assetRegistry,
    NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS: deployment.pairRegistry,
    NEXT_PUBLIC_LIQUIDITY_MANAGER_ADDRESS: deployment.liquidityManager,
    NEXT_PUBLIC_FEE_MANAGER_ADDRESS: deployment.feeManager,
    NEXT_PUBLIC_EMERGENCY_MANAGER_ADDRESS: deployment.emergencyManager,
    NEXT_PUBLIC_ACCESS_MANAGER_ADDRESS: deployment.accessManager,
    NEXT_PUBLIC_ORACLE_ADAPTER_ADDRESS: deployment.oracleAdapter,
    NEXT_PUBLIC_TREASURY_ADDRESS: deployment.treasury,
    NEXT_PUBLIC_TOKEN_FACTORY_ADDRESS: deployment.tokenFactory,
    NEXT_PUBLIC_UNISWAP_ROUTER_ADDRESS: deployment.uniswapRouter,
    NEXT_PUBLIC_UNISWAP_FACTORY_ADDRESS: deployment.uniswapFactory,
  };
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    if (!process.env[key] && value) out[key] = value;
  }
  return out;
}

const nextConfig: NextConfig = {
  env: addressesFromDeployment(),
  // Preview, Cursor desktop, and most cloud browsers hit 127.0.0.1, while `next dev`
  // treats localhost as the only allowed origin. Without this, /_next chunks 403 and
  // the client never hydrates (empty wallet button, no /api fetches, skeleton home).
  allowedDevOrigins: ["127.0.0.1", "localhost", "172.30.0.2"],
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-pg", "pg"],
  images: {
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
};

export default nextConfig;
