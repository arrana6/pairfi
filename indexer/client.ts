import "dotenv/config";
import { createPublicClient, http, type Address, type PublicClient } from "viem";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment } from "@/lib/chain/deployment.server";
import type { ProtocolAddresses } from "@/lib/chain/addresses";

export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337);
export const RPC_URL = process.env.INDEXER_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8545";
export const POLL_MS = Number(process.env.INDEXER_POLL_MS ?? 2000);
export const START_BLOCK = BigInt(process.env.INDEXER_START_BLOCK ?? 0);
export const BATCH_SIZE = BigInt(process.env.INDEXER_BATCH_SIZE ?? 2000);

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

export const lower = (a: string): Address => a.toLowerCase() as Address;
