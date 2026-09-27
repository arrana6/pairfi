import type { Address, Hex, Log } from "viem";
import { prisma } from "@/lib/db";
import { isNonZeroBytes32, normalizeBytes32 } from "@/lib/graduation";
import { POOL_MANAGER_SWAP_EVENT } from "@/lib/indexer/v4-swap";
import { client, lower } from "./client";

type V4LogContext = {
  addresses: { v4PoolManager?: Address | null };
  v4PoolIds: Map<string, string>;
  transactions: Map<string, Address>;
};

type IndexedLog = Log<bigint, number, false> & { blockTimestamp?: bigint };

const POOL_ID_CHUNK = Number(process.env.INDEXER_V4_POOL_ID_CHUNK ?? 50);

export function registerV4Pool(ctx: V4LogContext, pairId: string, poolId: string | null | undefined) {
  const id = normalizeBytes32(poolId);
  if (!id || !isNonZeroBytes32(id)) return;
  ctx.v4PoolIds.set(id, pairId.toLowerCase());
}

export async function refreshV4PoolIds(ctx: V4LogContext) {
  const rows = await prisma.pairV4Graduation.findMany({ select: { pairId: true, poolId: true } });
  for (const row of rows) registerV4Pool(ctx, row.pairId, row.poolId);
}

/**
 * PairFi-only PoolManager Swap logs.
 * Filters by known sidecar poolIds when the RPC supports indexed topic OR.
 * Unknown Uniswap pools are dropped even if the node returns extra logs.
 */
export async function fetchV4SwapLogs(ctx: V4LogContext, fromBlock: bigint, toBlock: bigint): Promise<IndexedLog[]> {
  const poolManager = ctx.addresses.v4PoolManager;
  if (!poolManager) return [];
  await refreshV4PoolIds(ctx);
  const ids = [...ctx.v4PoolIds.keys()] as Hex[];
  if (ids.length === 0) return [];

  const collected: IndexedLog[] = [];
  const chunkSize = Number.isFinite(POOL_ID_CHUNK) && POOL_ID_CHUNK > 0 ? POOL_ID_CHUNK : 50;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    try {
      const logs = (await client.getLogs({
        address: poolManager,
        event: POOL_MANAGER_SWAP_EVENT,
        args: { id: chunk },
        fromBlock,
        toBlock,
      })) as IndexedLog[];
      collected.push(...logs);
    } catch (err) {
      console.warn(
        `[indexer] V4 poolId topic filter failed (${(err as Error).message.split("\n")[0]}); falling back to PoolManager Swap scan`,
      );
      const logs = (await client.getLogs({
        address: poolManager,
        event: POOL_MANAGER_SWAP_EVENT,
        fromBlock,
        toBlock,
      })) as IndexedLog[];
      collected.push(...logs);
      break;
    }
  }

  return collected.filter((log) => {
    if (lower(log.address) !== lower(poolManager)) return false;
    const topicId = typeof log.topics?.[1] === "string" ? normalizeBytes32(log.topics[1]) : null;
    return Boolean(topicId && ctx.v4PoolIds.has(topicId));
  });
}

export async function transactionFrom(ctx: V4LogContext, txHash: Hex): Promise<Address | null> {
  const cached = ctx.transactions.get(txHash.toLowerCase());
  if (cached) return cached;
  try {
    const tx = await client.getTransaction({ hash: txHash });
    const from = lower(tx.from);
    ctx.transactions.set(txHash.toLowerCase(), from);
    if (ctx.transactions.size > 2000) {
      const first = ctx.transactions.keys().next().value;
      if (first !== undefined) ctx.transactions.delete(first);
    }
    return from;
  } catch (err) {
    console.warn(`[indexer] getTransaction(${txHash}) failed: ${(err as Error).message.split("\n")[0]}`);
    return null;
  }
}
