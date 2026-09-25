import { createPublicClient, http, type PublicClient } from "viem";
import { activeChain } from "./config";

let cached: PublicClient | null = null;

/** Server-side RPC client for the configured wallet chain (testnet 46630 or local). */
export function appPublicClient(): PublicClient {
  if (cached) return cached;
  const url = process.env.INDEXER_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? activeChain.rpcUrls.default.http[0];
  cached = createPublicClient({
    chain: activeChain,
    transport: http(url, { timeout: 1800, retryCount: 0, batch: { wait: 5 } }),
  });
  return cached;
}
