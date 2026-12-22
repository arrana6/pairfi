/**
 * Read-only ERC-20 transfer indexer for Robinhood Chain 4663.
 * Stores logs once. DYOR requests read the stored rows and do not rescan the chain.
 * Never sends transactions. Does not start from the discovery worker.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import type { PublicClient } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { createDiscoveryClient } from "@/lib/discovery/live";
import { formatRpcError, withRpcRetry } from "@/lib/discovery/rpc";
import { createPrismaTransferScanStore } from "@/lib/agents/observations/prisma-scan-store";
import { runTransferScan } from "@/lib/agents/observations/transfer-scan";
import { discoveryBatchSize, discoveryChainId, discoveryConfirmations } from "@/lib/discovery/venues";
import { TRANSFER_INDEX_CHAIN_ID } from "@/lib/intel/constants";
import { assertTransferIndexChain } from "@/lib/intel/transfers/logs";

export function crashTransferIndexer(err: unknown): void {
  console.error(formatRpcError(err));
}

export async function runTransferIndexer(hooks: {
  createClient?: () => PublicClient;
} = {}): Promise<void> {
  const chainId = discoveryChainId();
  assertTransferIndexChain(chainId);
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Transfer indexer only reads Robinhood Chain ${ROBINHOOD_CHAIN_ID}.`);
  }
  const client = (hooks.createClient ?? createDiscoveryClient)();
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== TRANSFER_INDEX_CHAIN_ID) {
    throw new Error(`RPC returned chain ${rpcChain}, expected ${TRANSFER_INDEX_CHAIN_ID}.`);
  }
  const tokens = (process.env.TRANSFER_INDEX_TOKENS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => /^0x[0-9a-f]{40}$/.test(value));
  const discovered = tokens.length ? [] : await discoveredTokens(chainId);
  const addresses = tokens.length ? tokens : discovered;
  if (!addresses.length) {
    console.log("[transfers] no Robinhood 4663 tokens to index");
    return;
  }
  const batch = discoveryBatchSize();
  const confirmations = discoveryConfirmations();
  for (const token of addresses) {
    await indexToken(client, chainId, token, confirmations, batch);
  }
}

async function discoveredTokens(chainId: number): Promise<string[]> {
  const { prisma } = await import("@/lib/db");
  const rows = await prisma.discoveredAsset.findMany({
    where: { chainId },
    select: { normalizedAddress: true, firstSeenBlock: true },
    take: 100,
    orderBy: { firstSeenBlock: "desc" },
  });
  return rows.map((row) => row.normalizedAddress);
}

async function indexToken(client: PublicClient, chainId: number, token: string, confirmations: bigint, batch: bigint) {
  const { prisma } = await import("@/lib/db");
  const asset = await prisma.discoveredAsset.findUnique({ where: { id: `${chainId}:${token}` } });
  const cursor = await prisma.tokenTransferCursor.findUnique({
    where: { chainId_tokenAddress: { chainId, tokenAddress: token } },
  });
  const startBlock = cursor?.startBlock ?? asset?.firstSeenBlock ?? 0n;
  const result = await runTransferScan({
    client,
    chainId,
    tokenAddress: token,
    tokenStartBlock: startBlock,
    confirmations,
    batchSize: batch,
    decimals: asset?.decimals ?? null,
    totalSupplyRaw: asset?.totalSupply?.toFixed() ?? null,
    store: createPrismaTransferScanStore(),
  });
  console.log(`[transfers] ${token} ${result.status} inserted=${result.inserted} safe=${result.safeHead}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runTransferIndexer().catch((err) => {
    crashTransferIndexer(err);
    process.exit(1);
  });
}
