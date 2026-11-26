import type { Address } from "viem";
import { prisma, withNativeTransaction } from "@/lib/db";
import { canonicalLogAccepted, extensionStatus, nativeProjector, readHeaderRange } from "@/lib/indexer/canonical";
import { findNativeAncestor, nativeCheckpointHeader, quarantineOrphanedLaunches, rewindNativeCanonical } from "@/lib/indexer/native-canonical";
import { CanonicalRecoveryHalt, QuarantineStorageHalt } from "@/lib/indexer/recovery";
import { isQuarantineStorageError } from "@/lib/indexer/public-quarantine";
import { openCanonicalRecovery } from "@/lib/indexer/recovery-store";
import { BATCH_SIZE, CHAIN_ID, client } from "./client";
import { type Context, type IndexedLog, dynamicAddressesForLogs, handleLog } from "./handlers";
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
  const dynamic = dynamicAddressesForLogs(ctx, staticLogs);
  const v4Logs = await fetchV4SwapLogs(ctx, fromBlock, toBlock);
  const dynamicLogs: IndexedLog[] = [];
  for (let i = 0; i < dynamic.length; i += 200) {
    const chunk = dynamic.slice(i, i + 200);
    const logs = (await client.getLogs({ address: chunk, fromBlock, toBlock })) as IndexedLog[];
    dynamicLogs.push(...logs);
  }
  const combined = [...staticLogs, ...v4Logs, ...dynamicLogs];
  combined.sort(sortLogs);
  return combined;
}

export async function ingestBlockRange(
  ctx: Context,
  fromBlock: bigint,
  toBlock: bigint,
  factory: string,
): Promise<{ logCount: number; nextFrom: bigint }> {
  const headers = await readHeaderRange(
    async (number) => client.getBlock({ blockNumber: number }),
    fromBlock,
    toBlock,
  );
  for (const header of headers) {
    const block = await client.getBlock({ blockNumber: header.number });
    ctx.blockTimestamps.set(header.number, new Date(Number(block.timestamp) * 1000));
  }
  const previous = await nativeCheckpointHeader(CHAIN_ID);
  const status = extensionStatus(previous, headers);
  if (status === "malformed" || status === "gap") throw new Error(`Canonical native range refused: ${status}.`);
  if (status === "parent_mismatch") {
    const lookFrom = previous && previous.number > 64n ? previous.number - 64n : 0n;
    const canonical = await readHeaderRange(async (number) => client.getBlock({ blockNumber: number }), lookFrom, previous?.number ?? toBlock);
    const found = await findNativeAncestor(CHAIN_ID, canonical);
    if ("error" in found) {
      await haltNativeRecovery(previous, fromBlock, toBlock, "Canonical reorg exceeds the bounded ancestor window.");
      throw new CanonicalRecoveryHalt("native", "Canonical reorg exceeds the bounded ancestor window.");
    }
    const launches = await prisma.pair.count({ where: { blockNumber: { gt: found.ancestor.number } } })
      + await prisma.token.count({ where: { blockNumber: { gt: found.ancestor.number } } });
    if (launches) {
      try {
        await quarantineOrphanedLaunches({ chainId: CHAIN_ID, ancestor: found.ancestor });
      } catch (err) {
        if (isQuarantineStorageError(err)) {
          throw new QuarantineStorageHalt(
            "native",
            "PairQuarantine or TokenQuarantine is unavailable. Halted before rewind so orphaned launches are not replayed. Checkpoint, Pair, Token, and isPrimary were not changed. Apply the canonical indexing migration. This is not an RPC error.",
          );
        }
        throw err;
      }
      await haltNativeRecovery(previous, fromBlock, toBlock, "Reorg orphaned a PairFi launch. Projector stopped for operator recovery.", found.ancestor);
    }
    await rewindNativeCanonical({ chainId: CHAIN_ID, ancestor: found.ancestor, factory });
    if (found.ancestor.number + 1n !== fromBlock) return { logCount: 0, nextFrom: found.ancestor.number + 1n };
  }
  const tip = headers[headers.length - 1];
  if (!tip) return { logCount: 0, nextFrom: fromBlock };
  const logs = await fetchLogs(ctx, fromBlock, toBlock);
  await withNativeTransaction(async () => {
    for (const header of headers) {
      await prisma.canonicalBlock.upsert({
        where: { projector_chainId_number: { projector: nativeProjector(), chainId: CHAIN_ID, number: header.number } },
        create: { projector: nativeProjector(), chainId: CHAIN_ID, ...header },
        update: { hash: header.hash, parentHash: header.parentHash },
      });
    }
    for (const log of logs) {
      if (!canonicalLogAccepted(log)) continue;
      await handleLog(ctx, log);
    }
    await prisma.indexerState.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        lastBlock: toBlock,
        chainId: CHAIN_ID,
        factory: factory.toLowerCase(),
        lastBlockHash: tip.hash,
        lastParentHash: tip.parentHash,
      },
      update: {
        lastBlock: toBlock,
        chainId: CHAIN_ID,
        factory: factory.toLowerCase(),
        lastBlockHash: tip.hash,
        lastParentHash: tip.parentHash,
      },
    });
  });
  return { logCount: logs.length, nextFrom: toBlock + 1n };
}

async function haltNativeRecovery(
  checkpoint: { number: bigint; hash: string; parentHash: string } | null,
  affectedFrom: bigint,
  affectedTo: bigint,
  error: string,
  proposed?: { number: bigint; hash: string; parentHash: string },
): Promise<never> {
  try {
    await openCanonicalRecovery({
      projector: nativeProjector(),
      chainId: CHAIN_ID,
      checkpoint,
      affectedFrom,
      affectedTo,
      error,
      proposed: proposed ?? null,
    });
  } catch (err) {
    throw new CanonicalRecoveryHalt("native", `Projector stopped. Recovery evidence was not stored: ${(err as Error).message}`);
  }
  throw new CanonicalRecoveryHalt("native", error);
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
    cursor = result.nextFrom;
  }
  return { batches, logs, fromBlock, toBlock: latest };
}
