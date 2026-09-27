import { formatUnits } from "viem";
import {
  divPlain,
  formatPlain,
  fromScaledInt,
  isZero,
  mulPlain,
  parsePlain,
  subPlain,
  toScaledInt,
  type PlainDec,
} from "@/lib/decimal-plain";
import { formatQuotePrice, formatUsdPrice } from "@/lib/format";

/**
 * Pair-specific weighted-average position accounting.
 *
 * Curve fee semantics (BondingCurve.sol):
 * - Buy: wallet pays `quoteUsed` (`Buy.quoteIn`), which already includes the trading fee.
 *   The curve reserve only increases by `quoteUsed - fee`. Cost basis uses `quoteIn` — do not
 *   add `fee` again.
 * - Sell: wallet receives `quoteOut` (`Sell.quoteOut`) after the fee is taken from gross
 *   curve output. Realized proceeds use `quoteOut` — do not subtract `fee` again.
 *
 * Indexer `Trade.amountIn` / `amountOut` store those event fields as raw integer units.
 * `Trade.valueUsd` is quoteAmount × quote USD at index time (trade-time oracle), not
 * today's quote price applied to historical spend.
 */

export const USD_SCALE = 18;
export const BASE_TOKEN_DECIMALS = 18;

export type PairTradeInput = {
  pairId: string;
  side: "BUY" | "SELL";
  /** Raw base units: BUY tokensOut / SELL tokensIn. */
  baseAmountRaw: bigint | string;
  /** Raw quote units: BUY spend including fee / SELL net proceeds after fee. */
  quoteAmountRaw: bigint | string;
  /** Indexed trade-time USD notional (`Trade.valueUsd`). */
  valueUsd?: string | null;
  feeRaw?: bigint | string | null;
  timestamp?: string | number | Date;
  logIndex?: number;
  blockNumber?: string | number | bigint;
};

export type PairPositionAccounting = {
  pairId: string;
  quantityRaw: bigint;
  costBasisQuoteRaw: bigint;
  /** Remaining cost in 1e18 USD units. Null if any buy lacked indexed USD. */
  costBasisUsdRaw: bigint | null;
  realizedPnlQuoteRaw: bigint;
  realizedPnlUsdRaw: bigint | null;
  totalBoughtQuoteRaw: bigint;
  totalSoldQuoteRaw: bigint;
  buyCount: number;
  sellCount: number;
  usdComplete: boolean;
};

function asRaw(v: bigint | string | number): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return 0n;
    return BigInt(Math.trunc(v));
  }
  const s = v.trim();
  if (!s) return 0n;
  if (s.includes(".") || /[eE]/.test(s)) {
    const d = parsePlain(s);
    if (!d || d.scale !== 0) {
      // Indexer stores raw integers; a decimal here is already unscaled integer text.
      const whole = s.split(".")[0] || "0";
      try {
        return BigInt(whole);
      } catch {
        return 0n;
      }
    }
    return d.neg ? -d.unscaled : d.unscaled;
  }
  try {
    return BigInt(s);
  } catch {
    return 0n;
  }
}

function parseUsdRaw(value: string | null | undefined): bigint | null {
  if (value === null || value === undefined || value === "") return null;
  const d = parsePlain(value);
  if (!d) return null;
  return toScaledInt(d, USD_SCALE);
}

function sortTrades(trades: PairTradeInput[]): PairTradeInput[] {
  return [...trades].sort((a, b) => {
    const ba = asRaw(a.blockNumber ?? 0);
    const bb = asRaw(b.blockNumber ?? 0);
    if (ba !== bb) return ba < bb ? -1 : 1;
    const la = a.logIndex ?? 0;
    const lb = b.logIndex ?? 0;
    if (la !== lb) return la - lb;
    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    return ta - tb;
  });
}

function emptyAccounting(pairId: string): PairPositionAccounting {
  return {
    pairId,
    quantityRaw: 0n,
    costBasisQuoteRaw: 0n,
    costBasisUsdRaw: 0n,
    realizedPnlQuoteRaw: 0n,
    realizedPnlUsdRaw: 0n,
    totalBoughtQuoteRaw: 0n,
    totalSoldQuoteRaw: 0n,
    buyCount: 0,
    sellCount: 0,
    usdComplete: true,
  };
}

/**
 * Weighted-average cost for a single pairId. Trades for other pairs are ignored.
 */
export function computePairPosition(trades: PairTradeInput[], pairId: string): PairPositionAccounting {
  const id = pairId.toLowerCase();
  const acc = emptyAccounting(id);
  const scoped = sortTrades(trades.filter((t) => t.pairId.toLowerCase() === id));

  for (const t of scoped) {
    const base = asRaw(t.baseAmountRaw);
    const quote = asRaw(t.quoteAmountRaw);
    if (base < 0n || quote < 0n) continue;
    const usd = parseUsdRaw(t.valueUsd ?? null);

    if (t.side === "BUY") {
      acc.quantityRaw += base;
      acc.costBasisQuoteRaw += quote;
      acc.totalBoughtQuoteRaw += quote;
      acc.buyCount += 1;
      if (!acc.usdComplete || usd === null) {
        acc.usdComplete = false;
        acc.costBasisUsdRaw = null;
        if (acc.realizedPnlUsdRaw !== null && acc.sellCount === 0) acc.realizedPnlUsdRaw = null;
      } else if (acc.costBasisUsdRaw !== null) {
        acc.costBasisUsdRaw += usd;
      }
      continue;
    }

    acc.sellCount += 1;
    acc.totalSoldQuoteRaw += quote;
    const trackedSold = acc.quantityRaw === 0n ? 0n : base > acc.quantityRaw ? acc.quantityRaw : base;
    const proceedsTracked = base === 0n || trackedSold === 0n ? 0n : trackedSold === base ? quote : (quote * trackedSold) / base;
    const proceedsUntracked = quote - proceedsTracked;

    let assignedQuote = 0n;
    let assignedUsd = 0n;
    if (trackedSold > 0n && acc.quantityRaw > 0n) {
      if (trackedSold === acc.quantityRaw) {
        assignedQuote = acc.costBasisQuoteRaw;
        acc.costBasisQuoteRaw = 0n;
        if (acc.costBasisUsdRaw !== null) {
          assignedUsd = acc.costBasisUsdRaw;
          acc.costBasisUsdRaw = 0n;
        }
      } else {
        assignedQuote = (acc.costBasisQuoteRaw * trackedSold) / acc.quantityRaw;
        acc.costBasisQuoteRaw -= assignedQuote;
        if (acc.costBasisUsdRaw !== null) {
          assignedUsd = (acc.costBasisUsdRaw * trackedSold) / acc.quantityRaw;
          acc.costBasisUsdRaw -= assignedUsd;
        }
      }
      acc.quantityRaw -= trackedSold;
    }

    acc.realizedPnlQuoteRaw += proceedsTracked - assignedQuote + proceedsUntracked;
    if (acc.usdComplete && usd !== null && acc.realizedPnlUsdRaw !== null) {
      const usdTracked = base === 0n || trackedSold === 0n ? 0n : trackedSold === base ? usd : (usd * trackedSold) / base;
      acc.realizedPnlUsdRaw += usdTracked - assignedUsd + (usd - usdTracked);
    } else if (usd === null) {
      acc.usdComplete = false;
      acc.realizedPnlUsdRaw = acc.sellCount > 0 ? acc.realizedPnlUsdRaw : null;
    }
  }

  if (!acc.usdComplete) {
    acc.costBasisUsdRaw = null;
  }
  return acc;
}

export function dustThresholdRaw(decimals: number): bigint {
  const d = Math.max(0, Math.min(18, Math.floor(decimals)));
  const dustDecimals = Math.max(0, d - 8);
  return 10n ** BigInt(dustDecimals);
}

export function isMaterialMismatch(onChainRaw: bigint, trackedRaw: bigint, decimals = BASE_TOKEN_DECIMALS): boolean {
  const delta = onChainRaw > trackedRaw ? onChainRaw - trackedRaw : trackedRaw - onChainRaw;
  return delta > dustThresholdRaw(decimals);
}

export type PresentedPairPosition = {
  kind: "empty" | "indexing" | "open" | "mismatch" | "closed";
  quantityRaw: bigint;
  trackedQuantityRaw: bigint;
  onChainQuantityRaw: bigint | null;
  costBasisQuoteRaw: bigint;
  costBasisUsdRaw: bigint | null;
  averageEntryQuote: string | null;
  averageEntryUsd: string | null;
  currentValueQuote: string | null;
  currentValueUsd: string | null;
  unrealizedPnlQuote: string | null;
  unrealizedPnlUsd: string | null;
  unrealizedPnlPct: string | null;
  realizedPnlQuote: string | null;
  realizedPnlUsd: string | null;
  hasRealizedPnl: boolean;
  mismatch: boolean;
  usdReliable: boolean;
  disclaimer: string | null;
};

function humanFromRaw(raw: bigint, decimals: number): PlainDec {
  return fromScaledInt(raw, decimals);
}

function signedUsdFromRaw(raw: bigint | null): string | null {
  if (raw === null) return null;
  const mag = raw < 0n ? -raw : raw;
  const body = formatUsdPrice(formatUnits(mag, USD_SCALE));
  if (raw === 0n) return body;
  if (raw < 0n) return body.startsWith("-") ? body : `-${body}`;
  return `+${body}`;
}

function pnlPct(pnl: PlainDec, cost: PlainDec): string | null {
  if (isZero(cost)) return null;
  const ratio = divPlain(pnl, cost, 8);
  if (!ratio) return null;
  const pct = mulPlain(ratio, parsePlain("100")!);
  const body = formatPlain(pct, { maxFrac: 2, minFrac: 2, stripTrailing: false });
  if (body === "0.00" || body === "-0.00" || body === "0") return "0.00%";
  if (pct.neg) return `${body}%`;
  return `+${body}%`;
}

export function presentPairPosition(args: {
  accounting: PairPositionAccounting;
  onChainBalanceRaw: bigint | null;
  priceQuote: string | null | undefined;
  priceUsd: string | null | undefined;
  quoteDecimals: number;
  baseDecimals?: number;
  quoteSymbol?: string;
}): PresentedPairPosition {
  const baseDecimals = args.baseDecimals ?? BASE_TOKEN_DECIMALS;
  const qDec = args.quoteDecimals;
  const acc = args.accounting;
  const onChain = args.onChainBalanceRaw;
  const tracked = acc.quantityRaw < 0n ? 0n : acc.quantityRaw;
  const displayQty = onChain ?? tracked;
  const mismatch = onChain !== null && isMaterialMismatch(onChain, tracked, baseDecimals);
  const hasRealizedPnl = acc.sellCount > 0;
  const usdReliable = acc.usdComplete && acc.costBasisUsdRaw !== null;

  const avgQuoteHuman = tracked > 0n ? divHuman(humanFromRaw(acc.costBasisQuoteRaw, qDec), humanFromRaw(tracked, baseDecimals)) : null;
  const avgUsdHuman =
    tracked > 0n && acc.costBasisUsdRaw !== null ? divHuman(humanFromRaw(acc.costBasisUsdRaw, USD_SCALE), humanFromRaw(tracked, baseDecimals)) : null;

  const priceQ = args.priceQuote ? parsePlain(args.priceQuote) : null;
  const priceU = args.priceUsd ? parsePlain(args.priceUsd) : null;
  const qtyHuman = humanFromRaw(displayQty, baseDecimals);
  const currentQuote = priceQ && displayQty > 0n ? mulPlain(qtyHuman, priceQ) : null;
  const currentUsd = priceU && displayQty > 0n ? mulPlain(qtyHuman, priceU) : null;

  const costQ = humanFromRaw(acc.costBasisQuoteRaw, qDec);
  const costU = acc.costBasisUsdRaw !== null ? humanFromRaw(acc.costBasisUsdRaw, USD_SCALE) : null;
  const canTrustPnl = !mismatch && tracked > 0n && displayQty > 0n;
  const unrealQ = canTrustPnl && currentQuote ? subPlain(currentQuote, costQ) : null;
  const unrealU = canTrustPnl && currentUsd && costU ? subPlain(currentUsd, costU) : null;

  const noTrades = acc.buyCount === 0 && acc.sellCount === 0;
  let kind: PresentedPairPosition["kind"] = "empty";
  if (noTrades && (onChain === null || onChain === 0n)) kind = "empty";
  else if (noTrades && onChain !== null && onChain > 0n) kind = "indexing";
  else if (displayQty === 0n && tracked === 0n) kind = hasRealizedPnl ? "closed" : "empty";
  else if (mismatch) kind = "mismatch";
  else kind = "open";

  let disclaimer: string | null = null;
  if (kind === "indexing") disclaimer = "Waiting for PairFi trades to index.";
  else if (kind === "mismatch" && onChain !== null && onChain > tracked) {
    disclaimer = "Updating PairFi cost basis. Cost basis currently reflects indexed trades only.";
  } else if (kind === "mismatch") {
    disclaimer = "Cost basis based on PairFi trades only. Part of this balance has untracked cost basis.";
  }

  const pct = unrealU && costU ? pnlPct(unrealU, costU) : unrealQ ? pnlPct(unrealQ, costQ) : null;

  return {
    kind,
    quantityRaw: displayQty,
    trackedQuantityRaw: tracked,
    onChainQuantityRaw: onChain,
    costBasisQuoteRaw: acc.costBasisQuoteRaw,
    costBasisUsdRaw: acc.costBasisUsdRaw,
    averageEntryQuote: avgQuoteHuman ? formatQuotePrice(avgQuoteHuman) : null,
    averageEntryUsd: avgUsdHuman ? formatUsdPrice(avgUsdHuman) : null,
    currentValueQuote: currentQuote ? formatQuotePrice(plainToString(currentQuote), args.quoteSymbol) : null,
    currentValueUsd: currentUsd ? formatUsdPrice(plainToString(currentUsd)) : null,
    unrealizedPnlQuote: kind === "open" && unrealQ ? signedQuote(unrealQ, args.quoteSymbol) : null,
    unrealizedPnlUsd: kind === "open" && unrealU ? signedUsdPlain(unrealU) : null,
    unrealizedPnlPct: kind === "open" ? pct : null,
    realizedPnlQuote: hasRealizedPnl ? signedQuote(humanFromRaw(acc.realizedPnlQuoteRaw, qDec), args.quoteSymbol) : null,
    realizedPnlUsd: hasRealizedPnl && acc.usdComplete && acc.realizedPnlUsdRaw !== null ? signedUsdFromRaw(acc.realizedPnlUsdRaw) : null,
    hasRealizedPnl,
    mismatch,
    usdReliable,
    disclaimer,
  };
}

function divHuman(num: PlainDec, den: PlainDec): string | null {
  const q = divPlain(num, den, 18);
  if (!q) return null;
  return plainToString(q);
}

function plainToString(d: PlainDec): string {
  return formatPlain(d, { maxFrac: Math.max(d.scale, 18), minFrac: 0 });
}

function signedQuote(d: PlainDec, symbol?: string): string {
  const body = formatQuotePrice(plainToString({ ...d, neg: false }), symbol);
  if (isZero(d)) return body;
  return d.neg ? `-${body}` : `+${body}`;
}

function signedUsdPlain(d: PlainDec): string {
  const body = formatUsdPrice(plainToString({ ...d, neg: false }));
  if (isZero(d)) return body;
  return d.neg ? `-${body}` : `+${body}`;
}

export function tradeToAccountingInput(t: {
  pairId: string;
  side: "BUY" | "SELL";
  amountIn: string;
  amountOut: string;
  valueUsd?: string | null;
  fee?: string | null;
  timestamp?: string;
  logIndex?: number;
  blockNumber?: string;
}): PairTradeInput {
  return {
    pairId: t.pairId,
    side: t.side,
    baseAmountRaw: t.side === "BUY" ? t.amountOut : t.amountIn,
    quoteAmountRaw: t.side === "BUY" ? t.amountIn : t.amountOut,
    valueUsd: t.valueUsd ?? null,
    feeRaw: t.fee ?? null,
    timestamp: t.timestamp,
    logIndex: t.logIndex,
    blockNumber: t.blockNumber,
  };
}

export { signedUsdFromRaw };
