import { BUCKETS, bucketStart } from "@/lib/analytics/math";
import { prisma, withNativeTransaction } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  CANONICAL_REORG_BOUND,
  foldPositions,
  locateCommonAncestor,
  nativeProjector,
  type CanonicalHeader,
} from "@/lib/indexer/canonical";
import { CanonicalRecoveryHalt, episodesFromLegacy, openQuarantineEpisode, planQuarantine, type QuarantineRecord } from "@/lib/indexer/recovery";

export async function nativeCheckpointHeader(chainId: number): Promise<CanonicalHeader | null> {
  const state = await prisma.indexerState.findUnique({ where: { id: 1 } });
  if (!state || state.chainId !== chainId || !state.lastBlockHash || !state.lastParentHash) return null;
  return { number: state.lastBlock, hash: state.lastBlockHash, parentHash: state.lastParentHash };
}

export async function storedNativeHeaders(chainId: number, from: bigint, to: bigint): Promise<CanonicalHeader[]> {
  const rows = await prisma.canonicalBlock.findMany({
    where: { projector: nativeProjector(), chainId, number: { gte: from, lte: to } },
    orderBy: { number: "asc" },
  });
  return rows.map((row) => ({ number: row.number, hash: row.hash, parentHash: row.parentHash }));
}

/** Rewinds native facts to a canonical ancestor. Refuses when the orphan window created a market. */
/** Records fork evidence and leaves Pair, Token, and isPrimary unchanged. */
export async function quarantineOrphanedLaunches(input: { chainId: number; ancestor: CanonicalHeader }) {
  return withNativeTransaction(() => writeQuarantine(prisma as Prisma.TransactionClient, input));
}

function quarantineRecord(existing: { releasedAt: Date | null; evidenceJson: unknown } | null): QuarantineRecord | null {
  if (!existing) return null;
  const releasedAt = existing.releasedAt?.toISOString() ?? null;
  return { releasedAt, episodes: episodesFromLegacy(existing.evidenceJson, releasedAt) };
}

function evidenceObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...(value as Record<string, unknown>) };
}

/** Appends a quarantine episode. An active row is not rewritten. Pair and Token rows are not touched. */
export async function writeQuarantine(db: Prisma.TransactionClient, input: { chainId: number; ancestor: CanonicalHeader }) {
  const pairs = await db.pair.findMany({
    where: { blockNumber: { gt: input.ancestor.number } },
    select: { pairId: true, blockNumber: true, txHash: true, isPrimary: true },
  });
  const tokens = await db.token.findMany({
    where: { blockNumber: { gt: input.ancestor.number } },
    select: { address: true, blockNumber: true, txHash: true },
  });
  const headers = await db.canonicalBlock.findMany({
    where: { projector: nativeProjector(), chainId: input.chainId, number: { gt: input.ancestor.number } },
  });
  for (const pair of pairs) {
    const existing = await db.pairQuarantine.findUnique({ where: { pairId: pair.pairId } });
    const plan = planQuarantine(existing, pair);
    if (!plan.write || plan.deletePair) continue;
    const header = headers.find((row) => row.number === pair.blockNumber);
    const opened = openQuarantineEpisode(quarantineRecord(existing), {
      subject: pair.pairId,
      blockNumber: pair.blockNumber.toString(),
      blockHash: header?.hash ?? null,
      txHash: pair.txHash,
      reason: "orphaned-launch",
      quarantinedAt: new Date().toISOString(),
    });
    if (!opened.wrote) continue;
    const evidenceJson = {
      ...evidenceObject(existing?.evidenceJson),
      episodes: opened.record.episodes,
      txHash: pair.txHash,
      isPrimary: pair.isPrimary,
      ancestor: input.ancestor.number.toString(),
      ancestorHash: input.ancestor.hash,
      deletePair: false,
    } as Prisma.InputJsonValue;
    const data = {
      chainId: input.chainId,
      blockNumber: pair.blockNumber,
      blockHash: header?.hash ?? null,
      reason: "orphaned-launch",
      releasedAt: null,
      evidenceJson,
    };
    if (!existing) await db.pairQuarantine.create({ data: { pairId: pair.pairId, ...data } });
    else await db.pairQuarantine.update({ where: { pairId: pair.pairId }, data });
  }
  for (const token of tokens) {
    const existing = await db.tokenQuarantine.findUnique({ where: { tokenAddress: token.address } });
    if (existing && existing.releasedAt == null) continue;
    const header = headers.find((row) => row.number === token.blockNumber);
    const opened = openQuarantineEpisode(quarantineRecord(existing), {
      subject: token.address,
      blockNumber: token.blockNumber.toString(),
      blockHash: header?.hash ?? null,
      txHash: token.txHash,
      reason: "orphaned-launch",
      quarantinedAt: new Date().toISOString(),
    });
    if (!opened.wrote) continue;
    const evidenceJson = {
      ...evidenceObject(existing?.evidenceJson),
      episodes: opened.record.episodes,
      txHash: token.txHash,
      ancestor: input.ancestor.number.toString(),
      ancestorHash: input.ancestor.hash,
    } as Prisma.InputJsonValue;
    const data = {
      chainId: input.chainId,
      blockNumber: token.blockNumber,
      blockHash: header?.hash ?? null,
      reason: "orphaned-launch",
      releasedAt: null,
      evidenceJson,
    };
    if (!existing) await db.tokenQuarantine.create({ data: { tokenAddress: token.address, ...data } });
    else await db.tokenQuarantine.update({ where: { tokenAddress: token.address }, data });
  }
  return { pairs: pairs.length, tokens: tokens.length };
}

export async function rewindNativeCanonical(input: {
  chainId: number;
  ancestor: CanonicalHeader;
  factory: string;
  operatorApproved?: boolean;
}): Promise<void> {
  await withNativeTransaction(async () => {
    const createdPairs = await prisma.pair.count({ where: { blockNumber: { gt: input.ancestor.number } } });
    const createdTokens = await prisma.token.count({ where: { blockNumber: { gt: input.ancestor.number } } });
    if ((createdPairs || createdTokens) && !input.operatorApproved) {
      throw new CanonicalRecoveryHalt("native", "Reorg orphaned a PairFi market creation. Refusing to delete markets or change isPrimary.");
    }
    await eraseNativeForkFacts(prisma as Prisma.TransactionClient, input);
    await prisma.indexerState.update({
      where: { id: 1 },
      data: {
        lastBlock: input.ancestor.number,
        chainId: input.chainId,
        factory: input.factory.toLowerCase(),
        lastBlockHash: input.ancestor.hash,
        lastParentHash: input.ancestor.parentHash,
      },
    });
  });
}

/**
 * Removes native fork facts above the ancestor and rebuilds positions and aggregates
 * from the trades that remain. Does not delete Pair or Token rows and does not move
 * the checkpoint. Caller commits this with the recovery status change.
 */
export async function eraseNativeForkFacts(db: Prisma.TransactionClient, input: { chainId: number; ancestor: CanonicalHeader }) {
  const orphanTrades = await db.trade.findMany({
    where: { blockNumber: { gt: input.ancestor.number } },
    select: { pairId: true, timestamp: true },
  });
  const pairIds = [...new Set(orphanTrades.map((row) => row.pairId))];
  await invalidateTradeSnapshots(db, orphanTrades);
  await db.trade.deleteMany({ where: { blockNumber: { gt: input.ancestor.number } } });
  await db.feeChange.deleteMany({ where: { blockNumber: { gt: input.ancestor.number } } });
  await db.protocolFeeEvent.deleteMany({ where: { blockNumber: { gt: input.ancestor.number } } });
  const deltas = await db.nativeHolderDelta.findMany({
    where: { chainId: input.chainId, blockNumber: { gt: input.ancestor.number } },
  });
  for (const delta of deltas) {
    await db.holder.updateMany({
      where: { tokenAddress: delta.tokenAddress, wallet: delta.wallet },
      data: { balance: { decrement: delta.delta } },
    });
  }
  await db.nativeHolderDelta.deleteMany({ where: { chainId: input.chainId, blockNumber: { gt: input.ancestor.number } } });
  const tokens = [...new Set(deltas.map((row) => row.tokenAddress))];
  for (const tokenAddress of tokens) {
    const holderCount = await db.holder.count({ where: { tokenAddress, balance: { gt: 0 } } });
    await db.pair.updateMany({ where: { baseToken: tokenAddress }, data: { holderCount } });
  }
  for (const pairId of pairIds) {
    const trades = await db.trade.findMany({
      where: { pairId },
      orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
    });
    const folded = foldPositions(trades.map((trade) => ({
      chainId: input.chainId,
      txHash: trade.txHash,
      logIndex: trade.logIndex,
      pairId,
      wallet: trade.wallet,
      side: trade.side === "SELL" ? "SELL" : "BUY",
      tokenAmount: BigInt(trade.side === "BUY" ? trade.amountOut.toFixed(0) : trade.amountIn.toFixed(0)),
      quoteAmount: BigInt(trade.side === "BUY" ? trade.amountIn.toFixed(0) : trade.amountOut.toFixed(0)),
      valueUsd: usdAtoms(trade.valueUsd.toFixed(6)),
      blockNumber: trade.blockNumber,
    })));
    await db.position.deleteMany({ where: { pairId } });
    for (const position of folded.values()) {
      const first = trades.find((trade) => trade.wallet.toLowerCase() === position.wallet);
      await db.position.create({
        data: {
          pairId,
          wallet: position.wallet,
          quantity: position.quantity.toString(),
          costBasisQuote: position.costBasisQuote.toString(),
          costBasisUsd: usdFromAtoms(position.costBasisUsd),
          realizedPnlUsd: usdFromAtoms(position.realizedPnlUsd),
          totalBoughtUsd: usdFromAtoms(position.totalBoughtUsd),
          totalSoldUsd: usdFromAtoms(position.totalSoldUsd),
          tradeCount: position.tradeCount,
          firstTradeAt: first?.timestamp ?? new Date(0),
        },
      });
    }
    const buyCount = trades.filter((trade) => trade.side === "BUY").length;
    const sellCount = trades.length - buyCount;
    const volume = trades.reduce((sum, trade) => sum.add(trade.valueUsd), new Prisma.Decimal(0));
    const last = trades.at(-1);
    await db.pair.update({
      where: { pairId },
      data: {
        tradeCount: trades.length,
        buyCount,
        sellCount,
        volumeTotalUsd: volume,
        uniqueTraders: new Set(trades.map((trade) => trade.wallet)).size,
        ...(last ? { priceQuote: last.priceQuote, priceUsd: last.priceUsd, lastTradeAt: last.timestamp } : {}),
      },
    });
  }
  const quoteAssets = await db.pair.findMany({ where: { pairId: { in: pairIds } }, select: { quoteAsset: true } });
  for (const asset of new Set(quoteAssets.map((row) => row.quoteAsset))) {
    const rows = await db.trade.findMany({ where: { pair: { quoteAsset: asset } }, select: { valueUsd: true } });
    const volume = rows.reduce((sum, row) => sum.add(row.valueUsd), new Prisma.Decimal(0));
    await db.asset.updateMany({ where: { address: asset }, data: { volumeTotalUsd: volume } });
  }
  await db.canonicalBlock.deleteMany({
    where: { projector: nativeProjector(), chainId: input.chainId, number: { gt: input.ancestor.number } },
  });
}

export async function findNativeAncestor(chainId: number, canonical: CanonicalHeader[]) {
  const tip = canonical.length ? canonical[canonical.length - 1]!.number : 0n;
  const from = tip > CANONICAL_REORG_BOUND ? tip - CANONICAL_REORG_BOUND : 0n;
  const stored = await storedNativeHeaders(chainId, from, tip + CANONICAL_REORG_BOUND);
  return locateCommonAncestor(stored, canonical, CANONICAL_REORG_BOUND);
}

/** Drops trade-derived buckets that overlap orphaned trades. Does not rebuild OHLCV or touch oracle marks. */
async function invalidateTradeSnapshots(db: Prisma.TransactionClient, trades: { pairId: string; timestamp: Date }[]) {
  const byPair = new Map<string, Date[]>();
  for (const trade of trades) {
    const stamps = byPair.get(trade.pairId) ?? [];
    stamps.push(trade.timestamp);
    byPair.set(trade.pairId, stamps);
  }
  for (const [pairId, stamps] of byPair) {
    const from = stamps.reduce((min, value) => (value < min ? value : min));
    const to = stamps.reduce((max, value) => (value > max ? value : max));
    for (const bucket of Object.keys(BUCKETS)) {
      const open = bucketStart(from, bucket);
      const end = bucketStart(to, bucket);
      const step = BUCKETS[bucket]! * 1000;
      await db.priceSnapshot.deleteMany({ where: { pairId, bucket, timestamp: { gte: open, lte: end } } });
      for (let time = open.getTime(); time <= end.getTime(); time += step) {
        const openTime = new Date(time);
        const id = `${pairId}:${bucket}:${openTime.toISOString()}`;
        await db.priceHistoryGap.upsert({
          where: { pairId_bucket_openTime: { pairId, bucket, openTime } },
          create: { id, pairId, bucket, openTime, reason: "orphaned-trade" },
          update: { reason: "orphaned-trade" },
        });
      }
    }
  }
}

function usdAtoms(value: string): bigint {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  const atoms = BigInt(whole || "0") * 1_000_000n + BigInt((fraction + "000000").slice(0, 6));
  return negative ? -atoms : atoms;
}

function usdFromAtoms(value: bigint): Prisma.Decimal {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 1_000_000n;
  const fraction = (abs % 1_000_000n).toString().padStart(6, "0");
  return new Prisma.Decimal(`${negative ? "-" : ""}${whole}.${fraction}`);
}
