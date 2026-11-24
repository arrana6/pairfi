import { humanAmount, mulPrice } from "./pricing";

export type RetainedSwapState = {
  sqrtPriceX96: string | null;
  liquidity: string | null;
  priceQuote: string | null;
  priceUsd: string | null;
  timestamp: Date;
  blockNumber: bigint;
  /** Set only when a retained canonical row stored the tick. Swap rows do not. */
  tick: number | null;
};

export type RetainedLiquidityState = {
  source: string;
  reserveBase: string | null;
  reserveQuote: string | null;
  liquidity: string | null;
  blockNumber: bigint;
};

export type RestoredMarketState = {
  proven: boolean;
  sqrtPriceX96: string | null;
  tick: number | null;
  liquidity: string | null;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidityUsd: string | null;
  lastSwapAt: Date | null;
  lastSwapBlock: bigint | null;
};

const V4_DELTA_SOURCES = new Set(["v4-modify-liquidity", "v4-liquidity-delta"]);

function provenTick(tick: number | null | undefined): number | null {
  return typeof tick === "number" && Number.isInteger(tick) ? tick : null;
}

/**
 * Constant-product USD depth from the quote reserve and a proven quote USD price.
 * Both sides are counted. Missing decimals or price stay null.
 */
export function v2LiquidityUsd(reserveQuote: string | null, quoteDecimals: number | null, quoteUsd: string | null): string | null {
  if (reserveQuote == null || quoteDecimals == null || quoteUsd == null) return null;
  let raw: bigint;
  try {
    raw = BigInt(reserveQuote);
  } catch {
    return null;
  }
  if (raw < 0n) return null;
  const human = humanAmount(raw, quoteDecimals);
  const side = mulPrice(human, quoteUsd);
  return mulPrice(side, "2");
}

/**
 * Fields restored after a discovery reorg. Stale tick and liquidityUsd are not inputs.
 * V4 liquidity deltas are not treated as absolute TVL.
 */
export function restoreMarketFields(input: {
  swap: RetainedSwapState | null;
  liquidity: RetainedLiquidityState | null;
  quoteDecimals: number | null;
  quoteUsd: string | null;
  rawMissing: boolean;
}): RestoredMarketState {
  const empty: RestoredMarketState = {
    proven: false,
    sqrtPriceX96: null,
    tick: null,
    liquidity: null,
    priceQuote: null,
    priceUsd: null,
    liquidityUsd: null,
    lastSwapAt: null,
    lastSwapBlock: null,
  };
  if (!input.swap || input.rawMissing) return empty;
  const snapshot = input.liquidity;
  const v4Delta = snapshot != null && V4_DELTA_SOURCES.has(snapshot.source);
  const liquidityUsd = v4Delta
    ? null
    : v2LiquidityUsd(snapshot?.source === "v2-sync" ? snapshot.reserveQuote : null, input.quoteDecimals, input.quoteUsd);
  return {
    proven: true,
    sqrtPriceX96: input.swap.sqrtPriceX96,
    tick: provenTick(input.swap.tick),
    liquidity: input.swap.liquidity,
    priceQuote: input.swap.priceQuote,
    priceUsd: input.swap.priceUsd,
    liquidityUsd,
    lastSwapAt: input.swap.timestamp,
    lastSwapBlock: input.swap.blockNumber,
  };
}
