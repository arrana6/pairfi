import "dotenv/config";
import { createPublicClient, http, type Address, type PublicClient, zeroAddress } from "viem";
import { activeChain, LOCAL_CHAIN_ID, ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { loadDeployment, readDeploymentFile, requireDeploymentFile, resolveIndexerStartBlock } from "@/lib/chain/deployment.server";
import type { ProtocolAddresses } from "@/lib/chain/addresses";
import { UNISWAP_V4_ROBINHOOD_4663 } from "@/lib/chain/uniswap";
import { redactRpcUrl } from "@/lib/http/redact-rpc";

export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? LOCAL_CHAIN_ID);
export const RPC_URL = process.env.INDEXER_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8545";
export const POLL_MS = Number(process.env.INDEXER_POLL_MS ?? 2000);
export const START_BLOCK = resolveIndexerStartBlock(CHAIN_ID);
export const BATCH_SIZE = BigInt(process.env.INDEXER_BATCH_SIZE ?? 2000);

if (CHAIN_ID !== LOCAL_CHAIN_ID) {
  requireDeploymentFile(CHAIN_ID);
  const rpc = RPC_URL.toLowerCase();
  if (rpc.includes("127.0.0.1") || rpc.includes("localhost") || rpc.includes("0.0.0.0")) {
    throw new Error(
      `Indexer on chain ${CHAIN_ID} refuses localhost RPC (${redactRpcUrl(RPC_URL)}). Set INDEXER_RPC_URL to the Robinhood Testnet RPC.`,
    );
  }
}

export const client: PublicClient = createPublicClient({
  chain: activeChain,
  transport: http(RPC_URL, { batch: true }),
});

export function resolveAddresses(): ProtocolAddresses {
  const partial = loadDeployment(CHAIN_ID);
  const required: (keyof ProtocolAddresses)[] = [
    "factory",
    "assetRegistry",
    "pairRegistry",
    "feeManager",
    "emergencyManager",
    "treasury",
    "oracleAdapter",
    "tokenFactory",
    "liquidityManager",
  ];
  for (const key of required) {
    if (!partial[key]) {
      throw new Error(
        `Missing address for ${key}. Set NEXT_PUBLIC_* env or deploy contracts (contracts/deployments/${CHAIN_ID}.json).`,
      );
    }
  }
  return partial as ProtocolAddresses;
}

/** Optional V4 manager for sidecar extras. Absent on 46630 V2 testnet; never invents a 4663 artifact. */
export function resolveOptionalV4LiquidityManager(chainId = CHAIN_ID): Address | null {
  const envValue = process.env.INDEXER_V4_LIQUIDITY_MANAGER;
  if (envValue && envValue !== zeroAddress) return lower(envValue);
  const fromFile = readDeploymentFile(chainId)?.v4LiquidityManager;
  if (fromFile && fromFile !== zeroAddress) return lower(fromFile);
  return null;
}

/**
 * Official Robinhood 4663 PoolManager, or an explicit indexer override.
 * Not inferred on 46630. PAIRFI_ENABLE_V4_TRADING does not control this.
 */
export function resolveOptionalV4PoolManager(chainId = CHAIN_ID): Address | null {
  const envValue = process.env.INDEXER_V4_POOL_MANAGER;
  if (envValue && envValue !== zeroAddress) return lower(envValue);
  if (chainId === ROBINHOOD_CHAIN_ID) return lower(UNISWAP_V4_ROBINHOOD_4663.poolManager);
  return null;
}

export const lower = (a: string): Address => a.toLowerCase() as Address;
