import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { fitSqlDecimal } from "@/lib/decimal-plain";
import { legacySwapId, swapId } from "./identity";
import type { DiscoverySwapRecord } from "./types";

function d(value: string | null | undefined, precision = 60, scale = 30): Prisma.Decimal | null {
  const fitted = fitSqlDecimal(value, precision, scale);
  if (fitted == null) return null;
  return new Prisma.Decimal(fitted);
}

function req(value: string, precision = 78, scale = 0): Prisma.Decimal {
  return new Prisma.Decimal(fitSqlDecimal(value, precision, scale) ?? "0");
}

export function chainOfMarket(marketId: string): number | null {
  const chainId = Number(marketId.split(":")[0]);
  return Number.isInteger(chainId) && chainId > 0 ? chainId : null;
}

function isUniqueConflict(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002";
}

function isNumericOverflow(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /numeric field overflow|P2020/i.test(message);
}

export class SwapIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SwapIdentityError";
  }
}

export type ExistingRawSwap = { chainId: number | null; txHash: string; logIndex: number };

/** Insert only when no raw row exists. Replay does not count. A conflicting chain is rejected. */
export function planSwapWrite(chainId: number, existing: ExistingRawSwap | null): "insert" | "replay" {
  if (!existing) return "insert";
  if (existing.chainId == null) throw new SwapIdentityError("Raw swap chain is not backfilled. Refusing to count it.");
  if (existing.chainId !== chainId) throw new SwapIdentityError("Raw swap belongs to another chain. Refusing to count it.");
  return "replay";
}

export function swapCreateData(row: DiscoverySwapRecord) {
  const chainId = chainOfMarket(row.marketId);
  return {
    ...row,
    id: chainId == null ? row.id : swapId(chainId, row.txHash, row.logIndex),
    chainId,
    amount0: req(row.amount0, 78, 0),
    amount1: req(row.amount1, 78, 0),
    baseAmount: req(row.baseAmount, 78, 0),
    quoteAmount: req(row.quoteAmount, 78, 0),
    priceQuote: req(row.priceQuote, 60, 30),
    priceUsd: d(row.priceUsd, 60, 30),
  };
}

type SwapWriter = Pick<typeof prisma, "discoverySwapReceipt" | "discoveredSwap" | "discoveredMarket">;

/** Counter deltas follow a chain + transaction + log receipt and its raw swap. Replay does not increment. */
export async function applyDiscoveryReceipts(db: SwapWriter, rows: DiscoverySwapRecord[], rawRows: DiscoverySwapRecord[] = []) {
  const rawIds = new Set(rawRows.map((row) => {
    const chainId = chainOfMarket(row.marketId);
    return chainId == null ? "" : swapId(chainId, row.txHash, row.logIndex);
  }));
  const inserted: DiscoverySwapRecord[] = [];
  for (const row of rows) {
    const chainId = chainOfMarket(row.marketId);
    if (chainId == null) throw new SwapIdentityError("Swap market has no chain.");
    const txHash = row.txHash.toLowerCase();
    const identity = swapId(chainId, txHash, row.logIndex);
    const receipt = await db.discoverySwapReceipt.findUnique({
      where: { chainId_txHash_logIndex: { chainId, txHash, logIndex: row.logIndex } },
      select: { chainId: true },
    });
    if (receipt) continue;
    const existing = await db.discoveredSwap.findFirst({
      where: {
        txHash,
        logIndex: row.logIndex,
        OR: [{ chainId }, { chainId: null }, { id: identity }, { id: legacySwapId(txHash, row.logIndex) }],
      },
      select: { chainId: true, txHash: true, logIndex: true },
    });
    const plan = planSwapWrite(chainId, existing);
    if (plan === "insert" && !rawIds.has(identity)) throw new SwapIdentityError("Receipt cannot be stored without its raw swap.");
    if (plan === "insert") {
      try {
        await db.discoveredSwap.create({ data: swapCreateData(row) });
      } catch (err) {
        if (!isUniqueConflict(err) && !isNumericOverflow(err)) throw err;
        const again = await db.discoveredSwap.findFirst({
          where: { txHash, logIndex: row.logIndex },
          select: { chainId: true, txHash: true, logIndex: true },
        });
        if (planSwapWrite(chainId, again) !== "replay") throw new SwapIdentityError("Raw swap insert was rejected.");
        await db.discoverySwapReceipt.create({
          data: { chainId, txHash, logIndex: row.logIndex, marketId: row.marketId, side: row.side, blockNumber: row.blockNumber },
        }).catch((receiptErr: unknown) => {
          if (!isUniqueConflict(receiptErr)) throw receiptErr;
        });
        continue;
      }
    }
    try {
      await db.discoverySwapReceipt.create({
        data: { chainId, txHash, logIndex: row.logIndex, marketId: row.marketId, side: row.side, blockNumber: row.blockNumber },
      });
    } catch (err) {
      if (isUniqueConflict(err)) continue;
      throw err;
    }
    if (plan === "insert") inserted.push(row);
  }
  const counts = new Map<string, { trade: number; buy: number; sell: number }>();
  for (const row of inserted) {
    const current = counts.get(row.marketId) ?? { trade: 0, buy: 0, sell: 0 };
    current.trade += 1;
    if (row.side === "BUY") current.buy += 1;
    if (row.side === "SELL") current.sell += 1;
    counts.set(row.marketId, current);
  }
  for (const [id, count] of counts) {
    await db.discoveredMarket.update({
      where: { id },
      data: { tradeCount: { increment: count.trade }, buyCount: { increment: count.buy }, sellCount: { increment: count.sell } },
    });
  }
}
