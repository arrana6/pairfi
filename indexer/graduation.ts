import type { Address, Hex } from "viem";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { PairRegistryAbi } from "@/lib/abis";
import {
  classifyOnChainGraduation,
  isOptionalV4GetterUnavailable,
  normalizeAddress,
  sortedCurrencies,
  type OnChainGraduation,
  type PairRegistryRead,
  type V4GraduationRecord,
} from "@/lib/graduation";
import { client } from "./client";

type RegistryContext = { addresses: { pairRegistry: Address } };
type IndexedLog = {
  transactionHash?: string | null;
  blockNumber?: bigint | null;
  logIndex?: number | null;
};

export type { OnChainGraduation };

async function existingV4Record(pairId: string): Promise<V4GraduationRecord | null> {
  const existing = await prisma.pairV4Graduation.findUnique({ where: { pairId } });
  if (!existing) return null;
  return {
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
  };
}

/**
 * Independent PairRegistry reads.
 * `getPair` is required. `getV4Graduation` is optional — missing on the deployed 46630 registry.
 */
export async function readOnChainGraduation(ctx: RegistryContext, pairId: string): Promise<OnChainGraduation> {
  const id = pairId as Hex;
  let pair: PairRegistryRead<{ ammPool?: string | null }>;
  try {
    const row = await client.readContract({
      address: ctx.addresses.pairRegistry,
      abi: PairRegistryAbi,
      functionName: "getPair",
      args: [id],
    });
    pair = { status: "ok", value: { ammPool: row.ammPool } };
  } catch {
    pair = { status: "failed" };
  }

  let v4: PairRegistryRead<V4GraduationRecord | null>;
  try {
    const rec = await client.readContract({
      address: ctx.addresses.pairRegistry,
      abi: PairRegistryAbi,
      functionName: "getV4Graduation",
      args: [id],
    });
    v4 = {
      status: "ok",
      value: {
        poolId: rec.poolId,
        positionId: rec.positionId,
        hook: rec.hook,
        locker: rec.locker,
        fee: rec.fee,
        tickSpacing: rec.tickSpacing,
      },
    };
  } catch (error) {
    v4 = isOptionalV4GetterUnavailable(error) ? { status: "unavailable" } : { status: "failed" };
  }

  const existingV4 = pair.status === "failed" || v4.status !== "ok" ? await existingV4Record(pairId) : null;
  return classifyOnChainGraduation({ pair, v4, existingV4 });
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
