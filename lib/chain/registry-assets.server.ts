import { zeroAddress, type Address } from "viem";
import type { Asset, AssetStatus, AssetType, OracleStatus, VerificationLevel } from "@/lib/api/types";
import { AssetRegistryAbi, OracleAdapterAbi } from "@/lib/abis";
import { rawToDecimal } from "@/lib/analytics/math";
import { activeChain } from "./config";
import { loadDeployment } from "./deployment.server";
import { appPublicClient } from "./public-client.server";

const ASSET_TYPES: AssetType[] = ["CRYPTO", "STABLECOIN", "STOCK_TOKEN", "ETF", "COMMODITY", "RWA", "FAN_TOKEN", "OTHER"];
const ASSET_STATUSES: (AssetStatus | null)[] = [null, "PENDING", "ACTIVE", "PAUSED", "DEPRECATED"];
const VERIFICATION: VerificationLevel[] = ["EXPERIMENTAL", "COMMUNITY", "VERIFIED"];
const ORACLE_STATUSES: OracleStatus[] = ["UNKNOWN", "HEALTHY", "STALE", "HALTED"];

type RegistryRow = {
  token: Address;
  chainId: bigint;
  decimals: number;
  assetType: number;
  status: number;
  verification: number;
  oracle: Address;
  addedAt: bigint;
  symbol: string;
  name: string;
};

/**
 * Read quote assets from the on-chain Asset Registry.
 * This is the source of truth for Launch — assets persist until paused/deprecated.
 */
export async function readOnchainRegistryAssets(): Promise<Asset[]> {
  const { assetRegistry, oracleAdapter } = loadDeployment(activeChain.id);
  if (!assetRegistry) {
    throw new Error(`Asset Registry is not configured for chain ${activeChain.id}.`);
  }

  const client = appPublicClient();
  const onChainId = await client.getChainId();
  if (onChainId !== activeChain.id) {
    throw new Error(`RPC reported chain ${onChainId}, expected ${activeChain.id}.`);
  }

  const rows = (await client.readContract({
    address: assetRegistry,
    abi: AssetRegistryAbi,
    functionName: "allAssets",
  })) as RegistryRow[];

  const assets: Asset[] = [];
  for (const row of rows) {
    const status = ASSET_STATUSES[Number(row.status)];
    if (!status) continue;
    const address = row.token.toLowerCase();
    const oracle = row.oracle && row.oracle !== zeroAddress ? row.oracle.toLowerCase() : null;
    let priceUsd: string | null = null;
    let oracleUpdatedAt: string | null = null;
    let oracleStatus: OracleStatus = oracle ? "UNKNOWN" : "UNKNOWN";

    if (oracle && oracleAdapter) {
      try {
        const [price, updatedAt, feedStatus] = (await client.readContract({
          address: oracleAdapter,
          abi: OracleAdapterAbi,
          functionName: "getPriceUsd",
          args: [row.token],
        })) as readonly [bigint, bigint, number];
        priceUsd = rawToDecimal(price, 18).toFixed();
        oracleUpdatedAt = new Date(Number(updatedAt) * 1000).toISOString();
        oracleStatus = ORACLE_STATUSES[Number(feedStatus)] ?? "UNKNOWN";
      } catch {
        oracleStatus = "UNKNOWN";
      }
    }

    assets.push({
      address,
      chainId: Number(row.chainId),
      symbol: row.symbol,
      name: row.name,
      type: ASSET_TYPES[Number(row.assetType)] ?? "OTHER",
      decimals: Number(row.decimals),
      oracle,
      status,
      verificationLevel: VERIFICATION[Number(row.verification)] ?? "EXPERIMENTAL",
      addedAt: new Date(Number(row.addedAt) * 1000).toISOString(),
      priceUsd,
      oracleUpdatedAt,
      oracleStatus,
      marketCount: 0,
      volumeTotalUsd: "0",
      liquidityTotalUsd: "0",
    });
  }
  return assets;
}
