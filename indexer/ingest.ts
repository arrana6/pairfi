import type { Address } from "viem";
import { prisma } from "@/lib/db";
import { BATCH_SIZE, CHAIN_ID, client } from "./client";
import { type Context, type IndexedLog, handleLog } from "./handlers";
import { fetchV4SwapLogs } from "./v4-logs";

function sortLogs(x: IndexedLog, y: IndexedLog) {
  if (x.blockNumber! !== y.blockNumber!) return x.blockNumber! < y.blockNumber! ? -1 : 1;
  return (x.logIndex ?? 0) - (y.logIndex ?? 0);
}

/**
 * Fetch all logs for the static protocol contracts plus every dynamic curve/token/pool address.
 * Addresses discovered while processing a batch (new launches) are picked up in the same range by a
 * second pass so their first events are never missed.
 */
export async function fetchLogs(ctx: Context, fromBlock: bigint, toBlock: bigint): Promise<IndexedLog[]> {
  const a = ctx.addresses;
  const staticAddresses: Address[] = [
    a.assetRegistry,
    a.tokenFactory,
    a.factory,
    a.pairRegistry,
    a.feeManager,
    a.emergencyManager,
    a.treasury,
    ...(a.v4LiquidityManager ? [a.v4LiquidityManager] : []),
  ];

  const staticLogs = (await client.getLogs({ address: staticAddresses, fromBlock, toBlock })) as IndexedLog[];
  staticLogs.sort(sortLogs);
  for (const log of staticLogs) await handleLog(ctx, log);

  const v4Logs = await fetchV4SwapLogs(ctx, fromBlock, toBlock);
  const dynamic = [...ctx.curves, ...ctx.tokens, ...ctx.pools];
  const dynamicLogs: IndexedLog[] = [];
  for (let i = 0; i < dynamic.length; i += 200) {
    const chunk = dynamic.slice(i, i + 200);
    const logs = (await client.getLogs({ address: chunk, fromBlock, toBlock })) as IndexedLog[];
    dynamicLogs.push(...logs);
  }
  const combined = [...v4Logs, ...dynamicLogs];
  combined.sort(sortLogs);
  return combined;
}

export async function ingestBlockRange(
  ctx: Context,
  fromBlock: bigint,
  toBlock: bigint,
  factory: string,
): Promise<{ logCount: number }> {
  const logs = await fetchLogs(ctx, fromBlock, toBlock);
  for (const log of logs) {
    await handleLog(ctx, log);
  }
  await prisma.indexerState.upsert({
    where: { id: 1 },
    create: { id: 1, lastBlock: toBlock, chainId: CHAIN_ID, factory: factory.toLowerCase() },
    update: { lastBlock: toBlock, chainId: CHAIN_ID, factory: factory.toLowerCase() },
  });
  return { logCount: logs.length };
}

export async function catchUpIndexer(ctx: Context, factory: string, latest: bigint, fromBlock: bigint) {
  let cursor = fromBlock;
  let batches = 0;
  let logs = 0;
  while (cursor <= latest) {
    const toBlock = cursor + BATCH_SIZE - 1n > latest ? latest : cursor + BATCH_SIZE - 1n;
    const result = await ingestBlockRange(ctx, cursor, toBlock, factory);
    batches += 1;
    logs += result.logCount;
    if (result.logCount) console.log(`[indexer] catch-up ${cursor}-${toBlock}: ${result.logCount} logs`);
    cursor = toBlock + 1n;
  }
  return { batches, logs, fromBlock, toBlock: latest };
}
