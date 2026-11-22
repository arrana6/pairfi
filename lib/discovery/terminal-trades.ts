/**
 * Large-trade helpers for Discovery market detail (pure, client-safe).
 * Filters indexed swap rows by a configurable USD threshold. Never invents USD size.
 */
import { mulPrice } from "@/lib/discovery/pricing";
import { tokenAmount } from "@/lib/discovery/terminal";

/** Default USD notional for the Large trades panel. Overridable via URL `minTradeUsd`. */
export const DEFAULT_LARGE_TRADE_USD = 1_000;

/** UI presets for the threshold control. */
export const LARGE_TRADE_USD_PRESETS = [100, 500, 1_000, 5_000, 10_000] as const;

export type LargeTradeSwapLike = {
  id: string;
  baseAmount: string;
  priceUsd: string | null;
  quoteAmount?: string;
};

export type LargeTradeFilterResult<T extends LargeTradeSwapLike> = {
  trades: T[];
  /** Swaps that had a usable USD notional (priced). */
  pricedCount: number;
  /** Swaps that met or exceeded the threshold. */
  matchedCount: number;
  thresholdUsd: number;
  /**
   * Null when the panel can render rows or an honest empty.
   * Set when USD sizing cannot be applied at all (no priced swaps).
   */
  unavailableReason: string | null;
  emptyReason: string | null;
};

/**
 * Coerce a user/URL threshold into a finite positive USD floor.
 * Invalid / missing → DEFAULT_LARGE_TRADE_USD.
 */
export function coerceLargeTradeUsd(value: unknown, fallback = DEFAULT_LARGE_TRADE_USD): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.max(n, 1), 10_000_000);
}

/**
 * USD notional of one swap: human base amount × priceUsd.
 * Returns null when price or amount is missing/invalid — never invents zero.
 */
export function swapNotionalUsd(
  swap: LargeTradeSwapLike,
  baseDecimals: number | null | undefined,
): string | null {
  if (swap.priceUsd == null || swap.priceUsd === "") return null;
  const amount = tokenAmount(swap.baseAmount, baseDecimals);
  if (amount == null) return null;
  const usd = mulPrice(amount, swap.priceUsd);
  if (usd == null || usd === "" || !Number.isFinite(Number(usd))) return null;
  return usd;
}

/**
 * Filter indexed swaps to those with USD notional ≥ threshold.
 * Empty / unavailable reasons stay honest: missing USD is not treated as $0.
 */
export function filterLargeTrades<T extends LargeTradeSwapLike>(
  swaps: readonly T[],
  baseDecimals: number | null | undefined,
  thresholdUsd: number,
): LargeTradeFilterResult<T> {
  const threshold = coerceLargeTradeUsd(thresholdUsd);
  if (!swaps.length) {
    return {
      trades: [],
      pricedCount: 0,
      matchedCount: 0,
      thresholdUsd: threshold,
      unavailableReason: null,
      emptyReason: "No trades in retained indexed history for this market.",
    };
  }

  const priced: { swap: T; usd: number }[] = [];
  for (const swap of swaps) {
    const raw = swapNotionalUsd(swap, baseDecimals);
    if (raw == null) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) continue;
    priced.push({ swap, usd: n });
  }

  if (priced.length === 0) {
    return {
      trades: [],
      pricedCount: 0,
      matchedCount: 0,
      thresholdUsd: threshold,
      unavailableReason:
        "Large-trade USD sizing is unavailable — indexed swaps for this market lack usable USD prices.",
      emptyReason: null,
    };
  }

  const trades = priced.filter((p) => p.usd >= threshold).map((p) => p.swap);
  return {
    trades,
    pricedCount: priced.length,
    matchedCount: trades.length,
    thresholdUsd: threshold,
    unavailableReason: null,
    emptyReason:
      trades.length === 0
        ? `No indexed trades at or above $${threshold.toLocaleString("en-US")} USD in the retained swaps returned for this market.`
        : null,
  };
}
