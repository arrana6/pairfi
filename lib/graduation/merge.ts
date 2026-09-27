import { normalizeAddress, type V4GraduationRecord } from "./model";

export type SidecarSnapshot = {
  pairId: string;
  poolId: string;
  positionId: string;
  hook: string;
  locker: string;
  fee: number;
  tickSpacing: number;
  currency0: string | null;
  currency1: string | null;
  sqrtPriceX96: string | null;
  tickLower: number | null;
  tickUpper: number | null;
  liquidity: string | null;
  baseAmount: string | null;
  quoteAmount: string | null;
  dustBase: string | null;
  dustQuote: string | null;
  txHash: string;
  logIndex: number;
};

function exactUint(value: string | bigint | { toString(): string } | null | undefined): string | null {
  if (value == null) return null;
  return value.toString();
}

/**
 * One sidecar row per pairId. Replays merge into the same row — they never create a second record.
 * Empty hook / zero fee / zero tickSpacing from enrichment events do not clobber canonical registry values.
 */
export function mergeV4Sidecar(
  pairId: string,
  existing: SidecarSnapshot | null,
  rec: V4GraduationRecord,
  log: { transactionHash?: string | null; logIndex?: number | null },
): SidecarSnapshot {
  const hook = normalizeAddress(rec.hook);
  const fee = Number(rec.fee);
  const tickSpacing = Number(rec.tickSpacing);
  const next: SidecarSnapshot = {
    pairId,
    poolId: rec.poolId.toLowerCase(),
    positionId: rec.positionId.toString(),
    hook: hook ?? existing?.hook ?? rec.locker.toLowerCase(),
    locker: rec.locker.toLowerCase(),
    fee: existing?.fee && !fee ? existing.fee : fee,
    tickSpacing: existing?.tickSpacing && !tickSpacing ? existing.tickSpacing : tickSpacing,
    currency0: rec.currency0 ? rec.currency0.toLowerCase() : existing?.currency0 ?? null,
    currency1: rec.currency1 ? rec.currency1.toLowerCase() : existing?.currency1 ?? null,
    sqrtPriceX96: rec.sqrtPriceX96 != null ? rec.sqrtPriceX96.toString() : existing?.sqrtPriceX96 ?? null,
    tickLower: rec.tickLower != null ? Number(rec.tickLower) : existing?.tickLower ?? null,
    tickUpper: rec.tickUpper != null ? Number(rec.tickUpper) : existing?.tickUpper ?? null,
    liquidity: rec.liquidity != null ? rec.liquidity.toString() : existing?.liquidity ?? null,
    baseAmount: rec.baseAmount != null ? exactUint(rec.baseAmount) : existing?.baseAmount ?? null,
    quoteAmount: rec.quoteAmount != null ? exactUint(rec.quoteAmount) : existing?.quoteAmount ?? null,
    dustBase: rec.dustBase != null ? exactUint(rec.dustBase) : existing?.dustBase ?? null,
    dustQuote: rec.dustQuote != null ? exactUint(rec.dustQuote) : existing?.dustQuote ?? null,
    txHash: log.transactionHash ?? existing?.txHash ?? "",
    logIndex: log.logIndex ?? existing?.logIndex ?? 0,
  };
  return next;
}

export function applyDust(existing: SidecarSnapshot | null, dustBase: string, dustQuote: string): SidecarSnapshot | null {
  if (!existing) return null;
  return { ...existing, dustBase, dustQuote };
}
