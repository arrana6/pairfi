import type { Address, Hex } from "viem";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { PairRegistryAbi } from "@/lib/abis";
import {
  isNonZeroBytes32,
  normalizeAddress,
  normalizeAmmPool,
  resolveIndexedAmmPool,
  sortedCurrencies,
  type V4GraduationRecord,
} from "@/lib/graduation";
import { client } from "./client";

type RegistryContext = { addresses: { pairRegistry: Address } };
type IndexedLog = {
  transactionHash?: string | null;
  blockNumber?: bigint | null;
  logIndex?: number | null;
};

export type OnChainGraduation = {
  kind: "V2" | "V4" | "UNKNOWN";
  ammPool: string | null | undefined;
  v4: V4GraduationRecord | null;
  readFailed: boolean;
};

export async function readOnChainGraduation(ctx: RegistryContext, pairId: string): Promise<OnChainGraduation> {
  try {
    const id = pairId as Hex;
    const [pair, v4] = await Promise.all([
      client.readContract({
        address: ctx.addresses.pairRegistry,
        abi: PairRegistryAbi,
        functionName: "getPair",
        args: [id],
      }),
      client.readContract({
        address: ctx.addresses.pairRegistry,
        abi: PairRegistryAbi,
        functionName: "getV4Graduation",
        args: [id],
      }),
    ]);
    if (isNonZeroBytes32(v4.poolId)) {
      return {
        kind: "V4",
        ammPool: null,
        v4: {
          poolId: v4.poolId,
          positionId: v4.positionId,
          hook: v4.hook,
          locker: v4.locker,
          fee: v4.fee,
          tickSpacing: v4.tickSpacing,
        },
        readFailed: false,
      };
    }
    const ammPool = normalizeAmmPool(pair.ammPool);
    return { kind: ammPool ? "V2" : "UNKNOWN", ammPool, v4: null, readFailed: false };
  } catch {
    const existing = await prisma.pairV4Graduation.findUnique({ where: { pairId } });
    const ammPool = resolveIndexedAmmPool({
      readFailed: true,
      existingV4: Boolean(existing),
    });
    return {
      kind: existing ? "V4" : "UNKNOWN",
      ammPool,
      v4: existing
        ? {
            poolId: existing.poolId,
            positionId: existing.positionId,
            hook: existing.hook,
            locker: existing.locker,
            fee: existing.fee,
            tickSpacing: existing.tickSpacing,
            currency0: existing.currency0,
            currency1: existing.currency1,
            sqrtPriceX96: existing.sqrtPriceX96,
            tickLower: existing.tickLower,
            tickUpper: existing.tickUpper,
            liquidity: existing.liquidity,
            baseAmount: existing.baseAmount?.toString() ?? null,
            quoteAmount: existing.quoteAmount?.toString() ?? null,
            dustBase: existing.dustBase?.toString() ?? null,
            dustQuote: existing.dustQuote?.toString() ?? null,
          }
        : null,
      readFailed: true,
    };
  }
}

export async function upsertV4Graduation(
  pairId: string,
  rec: V4GraduationRecord,
  log: IndexedLog,
  recordedAt: Date,
) {
  const pair = await prisma.pair.findUnique({ where: { pairId }, select: { pairId: true } });
  if (!pair) return;

  const poolId = rec.poolId.toLowerCase();
  const hook = normalizeAddress(rec.hook);
  const locker = rec.locker.toLowerCase();
  const positionId = rec.positionId.toString();
  const fee = Number(rec.fee);
  const tickSpacing = Number(rec.tickSpacing);
  const currencies =
    rec.currency0 && rec.currency1
      ? { currency0: rec.currency0.toLowerCase(), currency1: rec.currency1.toLowerCase() }
      : undefined;

  const update: Prisma.PairV4GraduationUncheckedUpdateInput = {
    poolId,
    positionId,
    locker,
    recordedAt,
    txHash: log.transactionHash!,
    blockNumber: log.blockNumber!,
    logIndex: log.logIndex!,
  };
  if (hook) update.hook = hook;
  if (fee) update.fee = fee;
  if (tickSpacing) update.tickSpacing = tickSpacing;
  if (currencies) {
    update.currency0 = currencies.currency0;
    update.currency1 = currencies.currency1;
  }
  if (rec.sqrtPriceX96 != null) update.sqrtPriceX96 = rec.sqrtPriceX96.toString();
  if (rec.tickLower != null) update.tickLower = Number(rec.tickLower);
  if (rec.tickUpper != null) update.tickUpper = Number(rec.tickUpper);
  if (rec.liquidity != null) update.liquidity = rec.liquidity.toString();
  if (rec.baseAmount != null) update.baseAmount = rec.baseAmount.toString();
  if (rec.quoteAmount != null) update.quoteAmount = rec.quoteAmount.toString();
  if (rec.dustBase != null) update.dustBase = rec.dustBase.toString();
  if (rec.dustQuote != null) update.dustQuote = rec.dustQuote.toString();

  await prisma.pairV4Graduation.upsert({
    where: { pairId },
    create: {
      pairId,
      poolId,
      positionId,
      hook: hook ?? locker,
      locker,
      fee,
      tickSpacing,
      currency0: currencies?.currency0 ?? null,
      currency1: currencies?.currency1 ?? null,
      sqrtPriceX96: rec.sqrtPriceX96 == null ? null : rec.sqrtPriceX96.toString(),
      tickLower: rec.tickLower == null ? null : Number(rec.tickLower),
      tickUpper: rec.tickUpper == null ? null : Number(rec.tickUpper),
      liquidity: rec.liquidity == null ? null : rec.liquidity.toString(),
      baseAmount: rec.baseAmount == null ? null : rec.baseAmount.toString(),
      quoteAmount: rec.quoteAmount == null ? null : rec.quoteAmount.toString(),
      dustBase: rec.dustBase == null ? null : rec.dustBase.toString(),
      dustQuote: rec.dustQuote == null ? null : rec.dustQuote.toString(),
      recordedAt,
      txHash: log.transactionHash!,
      blockNumber: log.blockNumber!,
      logIndex: log.logIndex!,
    },
    update,
  });
}

export async function markV4Graduated(pairId: string, graduatedAt: Date) {
  await prisma.pair.updateMany({
    where: { pairId },
    data: { ammPool: null, graduatedAt, status: "GRADUATED" },
  });
}

export function currenciesFromBaseQuote(base: string, quote: string) {
  return sortedCurrencies(base, quote);
}

export function lockerAddress(rec: { locker?: string | null }): Address | null {
  const locker = normalizeAddress(rec.locker);
  return locker as Address | null;
}
