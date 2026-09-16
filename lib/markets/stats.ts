import { divPlain, formatPlain, isZero, mulPlain, parsePlain } from "@/lib/decimal-plain";

/**
 * Market-overview metric sources (indexer-backed PairFi markets):
 *
 * FDV (`marketCapUsd`): last indexed USD price × token totalSupply.
 * 24h Volume (`volume24hUsd`): summed indexed Trade.valueUsd over the last 24 hours.
 * Liquidity (`liquidityUsd`):
 *   ACTIVE_CURVE / GRADUATING → redeemable quote reserve USD
 *     = decimal(realQuoteReserve) × quote USD.
 *     The stored Pair.liquidityUsd column is Decimal(38, 6) and rounds sub-microdollar
 *     dust to 0; overview derives from the raw reserve instead of that truncated column.
 *   GRADUATED → AMM / V4 pool TVL as indexed.
 * Holders (`holderCount`): Holder rows with balance > 0 whose wallet is not a protocol
 *   address (bonding curve, V2 AMM pool, graduation locker). Zero-balance rows are
 *   kept in the table but excluded from the count. After a full curve exit, only the
 *   curve holds supply, so the count is 0.
 * Trades (`tradeCount`): indexed Trade row count.
 * Graduation (`graduationProgress`):
 *   GRADUATED → 1
 *   else → min(1, max(realQuoteReserve / graduationTarget, tokensSold / curveSupply))
 *   both legs use raw integer units so the ratio is dimensionless.
 */

export function ratioPlain(numerator: string, denominator: string): number {
  const n = parsePlain(numerator);
  const d = parsePlain(denominator);
  if (!n || !d || isZero(d)) return 0;
  const q = divPlain(n, d, 24);
  if (!q || q.neg) return 0;
  const v = Number(formatPlain(q, { maxFrac: 24, grouping: false }));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

export function curveGraduationProgress(input: {
  status: string;
  realQuoteReserve: string;
  graduationTarget: string;
  tokensSold: string;
  curveSupply: string;
}): number {
  if (input.status === "GRADUATED") return 1;
  const byQuote = ratioPlain(input.realQuoteReserve, input.graduationTarget);
  const bySupply = ratioPlain(input.tokensSold, input.curveSupply);
  return Math.min(1, Math.max(0, Math.max(byQuote, bySupply)));
}

/** Redeemable curve quote reserve in USD. `realQuoteReserveRaw` is the raw on-chain integer. */
export function curveLiquidityUsdFromReserve(
  realQuoteReserveRaw: string,
  quoteDecimals: number,
  quoteUsd: string | null | undefined,
): string {
  const raw = parsePlain(realQuoteReserveRaw);
  if (!raw || isZero(raw) || raw.neg) return "0";
  const decimals = Math.max(0, Math.min(36, Math.floor(quoteDecimals)));
  const scale = { neg: false, unscaled: 10n ** BigInt(decimals), scale: 0 };
  const qty = divPlain(raw, scale, 18);
  if (!qty) return "0";
  const px = parsePlain(quoteUsd);
  if (!px || isZero(px) || px.neg) return "0";
  return formatPlain(mulPlain(qty, px), { maxFrac: 18, grouping: false });
}

export function overviewLiquidityUsd(input: {
  status: string;
  storedLiquidityUsd: string;
  realQuoteReserve: string;
  quoteDecimals: number;
  quoteUsd: string | null | undefined;
}): string {
  if (input.status === "ACTIVE_CURVE" || input.status === "GRADUATING") {
    return curveLiquidityUsdFromReserve(input.realQuoteReserve, input.quoteDecimals, input.quoteUsd);
  }
  return input.storedLiquidityUsd;
}

/** Mirrors indexer holderCount: nonzero balances, protocol wallets excluded. */
export function countExternalHolders(
  holders: readonly { wallet: string; balance: string }[],
  excluded: readonly string[],
): number {
  const skip = new Set(excluded.map((w) => w.toLowerCase()));
  let n = 0;
  for (const h of holders) {
    if (skip.has(h.wallet.toLowerCase())) continue;
    const b = parsePlain(h.balance);
    if (!b || isZero(b) || b.neg) continue;
    n += 1;
  }
  return n;
}
