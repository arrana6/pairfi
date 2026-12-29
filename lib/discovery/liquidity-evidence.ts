import { fitSqlDecimal } from "@/lib/decimal-plain";
import { assertDiscoveryFencePresent, transactionHoldsWriterFence, WriterFenceRequired } from "@/lib/discovery/writer-fence";
import type { LiquiditySnapshotRecord } from "./types";
import { humanAmount, mulPrice } from "./pricing";

/**
 * Absolute V4 liquidity is a later adapter. ModifyLiquidity is a signed delta,
 * not reserves and not pool TVL. StateView 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
 * can supply that absolute read. This increment does not call RPC and does not
 * persist the delta as a verified liquidity snapshot.
 */
export const V4_ABSOLUTE_LIQUIDITY_NEXT =
  "StateView absolute liquidity read; ModifyLiquidity deltas stay unpersisted";

const V2_SYNC_SOURCE = /^v2-sync:(\d+)$/;
const V3_LIQUIDITY_SOURCE = /^v3-(mint|burn):(\d+)$/;

/** One Sync log. The table unique key is (marketId, blockNumber, source) and has no log index column. */
export function v2SyncSnapshotSource(logIndex: number): string {
  if (!Number.isInteger(logIndex) || logIndex < 0) {
    throw new Error("V2 Sync snapshot requires a non-negative log index");
  }
  return `v2-sync:${logIndex}`;
}

export function v2SyncLogIndex(source: string): number | null {
  const match = V2_SYNC_SOURCE.exec(source);
  return match ? Number(match[1]) : null;
}

export function v3LiquidityLogIndex(source: string): number | null {
  const match = V3_LIQUIDITY_SOURCE.exec(source);
  return match ? Number(match[2]) : null;
}

/**
 * Constant-product evidence: both sides valued at the quote's canonical USD price.
 * USDG is the 1:1 peg. WETH uses an already known WETH/USDG price. Any other quote,
 * missing decimals, or a price that does not fit Decimal(38,6) stays null.
 */
export function v2ReserveLiquidityUsd(input: {
  reserveQuoteRaw: string;
  quoteDecimals: number | null;
  quoteUsd: string | null;
}): string | null {
  if (input.quoteUsd == null || input.quoteUsd === "") return null;
  if (input.quoteDecimals == null || !Number.isInteger(input.quoteDecimals) || input.quoteDecimals < 0 || input.quoteDecimals > 36) {
    return null;
  }
  if (!/^\d+$/.test(input.reserveQuoteRaw)) return null;
  const human = humanAmount(BigInt(input.reserveQuoteRaw), input.quoteDecimals);
  if (human == null) return null;
  const quoteSide = mulPrice(human, input.quoteUsd);
  if (quoteSide == null) return null;
  const bothSides = mulPrice(quoteSide, "2");
  if (bothSides == null) return null;
  return fitSqlDecimal(bothSides, 38, 6);
}

export type V2SnapshotWrite = {
  marketId: string;
  blockNumber: bigint;
  timestamp: Date;
  liquidity: null;
  reserveBase: string;
  reserveQuote: string;
  token0Amount: string;
  token1Amount: string;
  liquidityUsd: string | null;
  sqrtPriceX96: null;
  source: string;
};

function rawReserve(value: string | null): string | null {
  if (value == null || !/^\d+$/.test(value)) return null;
  const fitted = fitSqlDecimal(value, 78, 0);
  if (fitted == null || !/^\d+$/.test(fitted)) return null;
  return fitted;
}

/** V4 deltas and swap liquidity rows are dropped. Incomplete reserves are dropped. */
export function v2SnapshotWrite(row: LiquiditySnapshotRecord): V2SnapshotWrite | null {
  if (v2SyncLogIndex(row.source) == null) return null;
  const reserveBase = rawReserve(row.reserveBase);
  const reserveQuote = rawReserve(row.reserveQuote);
  const token0Amount = rawReserve(row.token0Amount);
  const token1Amount = rawReserve(row.token1Amount);
  if (!reserveBase || !reserveQuote || !token0Amount || !token1Amount) return null;
  return {
    marketId: row.marketId,
    blockNumber: row.blockNumber,
    timestamp: row.timestamp,
    liquidity: null,
    reserveBase,
    reserveQuote,
    token0Amount,
    token1Amount,
    liquidityUsd: row.liquidityUsd == null ? null : fitSqlDecimal(row.liquidityUsd, 38, 6),
    sqrtPriceX96: null,
    source: row.source,
  };
}

/** Each Sync log stays its own row. Ordering is block, then log index. */
export function v2LiquidityRows(rows: LiquiditySnapshotRecord[]): V2SnapshotWrite[] {
  return rows
    .map(v2SnapshotWrite)
    .filter((row): row is V2SnapshotWrite => row != null)
    .sort((a, b) => {
      if (a.blockNumber !== b.blockNumber) return a.blockNumber < b.blockNumber ? -1 : 1;
      return (v2SyncLogIndex(a.source) ?? 0) - (v2SyncLogIndex(b.source) ?? 0);
    });
}

type SnapshotUpsert = {
  where: { marketId_blockNumber_source: { marketId: string; blockNumber: bigint; source: string } };
  create: V2SnapshotWrite;
  update: Pick<V2SnapshotWrite, "timestamp" | "reserveBase" | "reserveQuote" | "token0Amount" | "token1Amount" | "liquidityUsd" | "liquidity" | "sqrtPriceX96">;
};

export async function persistV2LiquiditySnapshots(
  tx: { liquiditySnapshot: { upsert: (args: SnapshotUpsert) => Promise<unknown> } },
  rows: LiquiditySnapshotRecord[],
): Promise<number> {
  assertDiscoveryFencePresent();
  if (!transactionHoldsWriterFence(tx)) {
    throw new WriterFenceRequired(
      "Discovery snapshot writes require the transaction that already holds the fence row lock.",
    );
  }
  const writes = v2LiquidityRows(rows);
  for (const row of writes) {
    await tx.liquiditySnapshot.upsert({
      where: {
        marketId_blockNumber_source: { marketId: row.marketId, blockNumber: row.blockNumber, source: row.source },
      },
      create: row,
      update: {
        timestamp: row.timestamp,
        reserveBase: row.reserveBase,
        reserveQuote: row.reserveQuote,
        token0Amount: row.token0Amount,
        token1Amount: row.token1Amount,
        liquidityUsd: row.liquidityUsd,
        liquidity: null,
        sqrtPriceX96: null,
      },
    });
  }
  return writes.length;
}

export type V3SnapshotWrite = {
  marketId: string;
  blockNumber: bigint;
  timestamp: Date;
  liquidity: string;
  reserveBase: null;
  reserveQuote: null;
  token0Amount: string;
  token1Amount: string;
  liquidityUsd: null;
  sqrtPriceX96: null;
  source: string;
};

function rawAmount(value: string | null): string | null {
  if (value == null || !/^\d+$/.test(value)) return null;
  const fitted = fitSqlDecimal(value, 78, 0);
  if (fitted == null || !/^\d+$/.test(fitted)) return null;
  return fitted;
}

/** Mint/Burn position deltas only. Swap liquidity rows stay unpersisted. */
export function v3SnapshotWrite(row: LiquiditySnapshotRecord): V3SnapshotWrite | null {
  if (v3LiquidityLogIndex(row.source) == null) return null;
  const liquidity = rawAmount(row.liquidity);
  const token0Amount = rawAmount(row.token0Amount);
  const token1Amount = rawAmount(row.token1Amount);
  if (!liquidity || !token0Amount || !token1Amount) return null;
  return {
    marketId: row.marketId,
    blockNumber: row.blockNumber,
    timestamp: row.timestamp,
    liquidity,
    reserveBase: null,
    reserveQuote: null,
    token0Amount,
    token1Amount,
    liquidityUsd: null,
    sqrtPriceX96: null,
    source: row.source,
  };
}

export function v3LiquidityRows(rows: LiquiditySnapshotRecord[]): V3SnapshotWrite[] {
  return rows
    .map(v3SnapshotWrite)
    .filter((row): row is V3SnapshotWrite => row != null)
    .sort((a, b) => {
      if (a.blockNumber !== b.blockNumber) return a.blockNumber < b.blockNumber ? -1 : 1;
      return (v3LiquidityLogIndex(a.source) ?? 0) - (v3LiquidityLogIndex(b.source) ?? 0);
    });
}

type V3SnapshotUpsert = {
  where: { marketId_blockNumber_source: { marketId: string; blockNumber: bigint; source: string } };
  create: V3SnapshotWrite;
  update: Pick<V3SnapshotWrite, "timestamp" | "liquidity" | "token0Amount" | "token1Amount">;
};

/** Persists V3 Mint/Burn snapshots on the existing LiquiditySnapshot table. */
export async function persistV3LiquiditySnapshots(
  tx: { liquiditySnapshot: { upsert: (args: V3SnapshotUpsert) => Promise<unknown> } },
  rows: LiquiditySnapshotRecord[],
): Promise<number> {
  assertDiscoveryFencePresent();
  if (!transactionHoldsWriterFence(tx)) {
    throw new WriterFenceRequired(
      "Discovery snapshot writes require the transaction that already holds the fence row lock.",
    );
  }
  const writes = v3LiquidityRows(rows);
  for (const row of writes) {
    await tx.liquiditySnapshot.upsert({
      where: {
        marketId_blockNumber_source: { marketId: row.marketId, blockNumber: row.blockNumber, source: row.source },
      },
      create: row,
      update: {
        timestamp: row.timestamp,
        liquidity: row.liquidity,
        token0Amount: row.token0Amount,
        token1Amount: row.token1Amount,
      },
    });
  }
  return writes.length;
}
