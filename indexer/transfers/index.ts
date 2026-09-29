/**
 * Read-only ERC-20 transfer indexer for Robinhood Chain 4663.
 * Stores logs once. DYOR requests read the stored rows and do not rescan the chain.
 * Never sends transactions. Does not start from the discovery worker.
 */
import "dotenv/config";
import type { PublicClient } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { getBlockTimestamp } from "@/lib/discovery/erc20";
import { createDiscoveryClient } from "@/lib/discovery/live";
import { withRpcRetry } from "@/lib/discovery/rpc";
import { discoveryBatchSize, discoveryChainId, discoveryConfirmations } from "@/lib/discovery/venues";
import { TRANSFER_INDEX_CHAIN_ID } from "@/lib/intel/constants";
import { ERC20_TRANSFER_EVENT, assertTransferIndexChain, planTransferRanges, transferFactFromLog } from "@/lib/intel/transfers/logs";
import { persistTransferBatch } from "@/lib/intel/transfers/persist";

async function main() {
  const chainId = discoveryChainId();
  assertTransferIndexChain(chainId);
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Transfer indexer only reads Robinhood Chain ${ROBINHOOD_CHAIN_ID}.`);
  }
  const client = createDiscoveryClient();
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
  const head = await withRpcRetry(() => client.getBlockNumber());
  const confirmations = discoveryConfirmations();
  const safeHead = head > confirmations ? head - confirmations : 0n;
  const batch = discoveryBatchSize();
  for (const token of addresses) {
    await indexToken(client, chainId, token, safeHead, batch);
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

async function indexToken(client: PublicClient, chainId: number, token: string, safeHead: bigint, batch: bigint) {
  const { prisma } = await import("@/lib/db");
  const asset = await prisma.discoveredAsset.findUnique({ where: { id: `${chainId}:${token}` } });
  const cursor = await prisma.tokenTransferCursor.findUnique({
    where: { chainId_tokenAddress: { chainId, tokenAddress: token } },
  });
  const startBlock = cursor?.startBlock ?? asset?.firstSeenBlock ?? 0n;
  const from = cursor ? cursor.indexedToBlock + 1n : startBlock;
  if (from > safeHead) {
    console.log(`[transfers] ${token} caught up at ${cursor?.indexedToBlock ?? 0n}`);
    return;
  }
  const ranges = planTransferRanges(from, safeHead, batch);
  let coveredFrom = cursor?.coveredFrom ?? null;
  let coveredTo = cursor?.coveredTo ?? null;
  for (const range of ranges) {
    const logs = await withRpcRetry(() =>
      client.getLogs({
        address: token as `0x${string}`,
        event: ERC20_TRANSFER_EVENT,
        fromBlock: range.from,
        toBlock: range.to,
      }),
    );
    const stamps = new Map<string, string>();
    const facts = [];
    for (const log of logs) {
      if (log.blockNumber == null) continue;
      const key = log.blockNumber.toString();
      let stamp = stamps.get(key);
      if (!stamp) {
        const time = await withRpcRetry(() => getBlockTimestamp(client, log.blockNumber!));
        stamp = time.toISOString();
        stamps.set(key, stamp);
      }
      const fact = transferFactFromLog({ chainId, tokenAddress: token, log, timestamp: stamp });
      if (fact) facts.push(fact);
    }
    if (facts.length) {
      const earliest = facts.map((fact) => fact.timestamp).sort()[0]!;
      const latest = facts.map((fact) => fact.timestamp).sort().at(-1)!;
      if (!coveredFrom || Date.parse(earliest) < coveredFrom.getTime()) coveredFrom = new Date(earliest);
      if (!coveredTo || Date.parse(latest) > coveredTo.getTime()) coveredTo = new Date(latest);
    }
    const complete = range.to >= safeHead && startBlock <= (asset?.firstSeenBlock ?? startBlock);
    await persistTransferBatch({
      chainId,
      tokenAddress: token,
      transfers: facts,
      startBlock,
      indexedToBlock: range.to,
      completeness: complete ? "complete" : "partial",
      coveredFrom,
      coveredTo,
      totalSupplyRaw: asset?.totalSupply?.toFixed() ?? null,
      decimals: asset?.decimals ?? null,
      now: new Date(),
    });
    console.log(`[transfers] ${token} ${range.from}-${range.to} logs=${facts.length}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
