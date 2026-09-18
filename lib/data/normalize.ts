import { parseUnits } from "viem";
import { marketHealth } from "@/lib/analytics/health";
import { computeTrendingScore } from "@/lib/api/markets";
import type { Asset, Candle, Market, RelativePerformance, Trade } from "@/lib/api/types";
import { ZERO_ADDRESS } from "@/lib/chain/addresses";
import { liveChainId } from "@/lib/data/config";
import { classifyAssetType, classifyNarratives, isStableSymbol } from "@/lib/data/classify";
import type { LivePool, LiveToken } from "@/lib/data/types";

function usdString(n: number | null | undefined): string | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  return n.toString();
}

function ageSeconds(iso: string | null): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, (Date.now() - t) / 1000);
}

export function livePoolToMarket(p: LivePool): Market {
  const baseType = classifyAssetType({ symbol: p.base.symbol, name: p.base.name, categories: p.base.categories });
  const quoteType = classifyAssetType({ symbol: p.quote.symbol, name: p.quote.name, categories: p.quote.categories });
  const narratives = classifyNarratives({
    baseSymbol: p.base.symbol,
    quoteSymbol: p.quote.symbol,
    baseName: p.base.name,
    quoteName: p.quote.name,
    quoteType,
    baseType,
  });
  const tradesLast24h = p.tx24h ?? 0;
  const unique = (p.buyers24h ?? 0) + (p.sellers24h ?? 0);
  const relative =
    p.change24h !== null && p.quoteChange24h !== null ? p.change24h - p.quoteChange24h : p.change24h !== null && isStableSymbol(p.quote.symbol) ? p.change24h : null;
  const quoteReturn = p.quoteChange24h !== null ? p.quoteChange24h : isStableSymbol(p.quote.symbol) ? 0 : null;
  const health = marketHealth({
    liquidityUsd: p.liquidityUsd ?? 0,
    volume24hUsd: p.volume24hUsd ?? 0,
    holderCount: 0, // unknown on live DEX catalogs — do not invent a holder count
    ageSeconds: ageSeconds(p.createdAt),
    oracleHealthy: p.quotePriceUsd !== null && p.quotePriceUsd > 0,
    tradesLast24h,
    status: "GRADUATED",
  });
  const trending = computeTrendingScore({
    volume24h: p.volume24hUsd ?? 0,
    liquidity: p.liquidityUsd ?? 0,
    tradesLast24h,
    uniqueTraders: unique,
    relative24h: relative ?? 0,
    change24h: p.change24h ?? 0,
  });

  return {
    pairId: p.pairId,
    symbol: `${p.base.symbol} / ${p.quote.symbol}`,
    base: {
      address: p.base.address,
      symbol: p.base.symbol,
      name: p.base.name,
      totalSupply: p.base.totalSupply ?? "0",
      logoUrl: p.base.imageUrl,
      description: p.base.description,
      website: p.base.website,
      x: p.base.twitter,
      telegram: p.base.telegram,
      discord: p.base.discord,
      github: null,
    },
    quote: {
      address: p.quote.address,
      symbol: p.quote.symbol,
      name: p.quote.name,
      type: quoteType,
      decimals: p.quote.decimals,
      priceUsd: usdString(p.quotePriceUsd),
      oracleStatus: p.quotePriceUsd !== null ? "HEALTHY" : "UNKNOWN",
      status: "ACTIVE",
      verificationLevel: quoteType === "STOCK_TOKEN" || quoteType === "STABLECOIN" ? "VERIFIED" : "COMMUNITY",
    },
    status: "GRADUATED",
    hidden: false,
    flagged: false,
    flagNote: null,
    creator: ZERO_ADDRESS,
    createdAt: p.createdAt ?? new Date(0).toISOString(),
    graduatedAt: p.createdAt,
    bondingCurve: ZERO_ADDRESS,
    ammPool: p.address,
    graduationKind: "V2",
    v4: null,
    graduationDustBase: null,
    graduationDustQuote: null,
    curve: {
      totalSupply: p.base.totalSupply ?? "0",
      curveSupply: "0",
      virtualQuote0: "0",
      virtualToken0: "0",
      graduationTarget: "0",
      realQuoteReserve: "0",
      tokensSold: "0",
    },
    priceQuote: usdString(p.priceQuote),
    priceUsd: usdString(p.priceUsd),
    marketCapUsd: usdString(p.marketCapUsd ?? p.fdvUsd),
    liquidityUsd: usdString(p.liquidityUsd),
    volume24hUsd: usdString(p.volume24hUsd),
    volumeTotalUsd: null,
    tradeCount: p.tx24h ?? 0,
    buyCount: p.buys24h ?? 0,
    sellCount: p.sells24h ?? 0,
    holderCount: null,
    uniqueTraders: unique,
    lastTradeAt: p.lastTradeAt,
    graduationProgress: 1,
    change24h: p.change24h,
    quoteChange24h: quoteReturn,
    relative24h: relative,
    health: health.score,
    trendingScore: trending,
    narratives,
    isPrimary: true,
    dataSource: "live",
    dex: p.dex,
  };
}

export function liveTokenToAsset(t: LiveToken, marketCount: number, volumeTotalUsd: number | null, liquidityTotalUsd: number | null): Asset {
  const type = classifyAssetType({ symbol: t.symbol, name: t.name, categories: t.categories });
  return {
    address: t.address,
    chainId: liveChainId(),
    symbol: t.symbol,
    name: t.name,
    type,
    decimals: t.decimals,
    oracle: null,
    status: "ACTIVE",
    verificationLevel: type === "STOCK_TOKEN" || type === "STABLECOIN" ? "VERIFIED" : "COMMUNITY",
    addedAt: new Date(0).toISOString(),
    priceUsd: usdString(t.priceUsd),
    oracleUpdatedAt: t.priceUsd !== null ? new Date().toISOString() : null,
    oracleStatus: t.priceUsd !== null ? "HEALTHY" : "UNKNOWN",
    marketCount,
    volumeTotalUsd: usdString(volumeTotalUsd) ?? "0",
    liquidityTotalUsd: usdString(liquidityTotalUsd) ?? "0",
  };
}

export function ohlcvToCandles(rows: { t: number; o: number; h: number; l: number; c: number; v: number }[], quoteUsd: number | null): Candle[] {
  return rows.map((r) => {
    const q = quoteUsd && quoteUsd > 0 ? quoteUsd : null;
    return {
      t: new Date(r.t * 1000).toISOString(),
      o: r.o.toString(),
      h: r.h.toString(),
      l: r.l.toString(),
      c: r.c.toString(),
      oUsd: r.o.toString(),
      hUsd: r.h.toString(),
      lUsd: r.l.toString(),
      cUsd: r.c.toString(),
      quoteUsd: q !== null ? q.toString() : "0",
      v: r.v.toString(),
      mcap: "0",
      liq: "0",
      n: 0,
    };
  });
}

export function relativeFromChanges(period: string, tokenReturn: number | null, quoteReturn: number | null): RelativePerformance {
  const relative = tokenReturn !== null && quoteReturn !== null ? tokenReturn - quoteReturn : null;
  return {
    period,
    tokenReturn,
    quoteReturn,
    relativeReturn: relative,
    start: null,
    end: null,
    insufficientData: tokenReturn === null,
  };
}

function decimalToRaw(value: string, decimals: number): string {
  try {
    const [i, f = ""] = value.replace(/^-/, "").split(".");
    const frac = (f + "0".repeat(decimals)).slice(0, decimals);
    return parseUnits(`${i}.${frac}`, decimals).toString();
  } catch {
    return "0";
  }
}

export function gtTradesToTrades(
  pairId: string,
  trades: {
    id: string;
    txHash: string;
    timestamp: string;
    blockNumber: string;
    wallet: string;
    kind: "buy" | "sell";
    fromAmount: string;
    toAmount: string;
    fromAddress: string;
    toAddress: string;
    priceUsd: number | null;
    valueUsd: number | null;
  }[],
  base: LiveToken,
  quote: LiveToken,
): Trade[] {
  return trades.map((t, idx) => {
    const buyingBase = t.toAddress === base.address || (t.kind === "buy" && t.toAddress !== quote.address);
    const side = buyingBase ? "BUY" : "SELL";
    const amountIn = buyingBase ? decimalToRaw(t.fromAmount, quote.decimals) : decimalToRaw(t.fromAmount, base.decimals);
    const amountOut = buyingBase ? decimalToRaw(t.toAmount, base.decimals) : decimalToRaw(t.toAmount, quote.decimals);
    return {
      id: t.id || `${t.txHash}-${idx}`,
      pairId,
      txHash: t.txHash,
      logIndex: idx,
      blockNumber: t.blockNumber || "0",
      timestamp: t.timestamp,
      wallet: t.wallet,
      side,
      venue: "AMM",
      amountIn,
      amountOut,
      fee: "0",
      priceQuote: "0",
      priceUsd: usdString(t.priceUsd) ?? "0",
      valueUsd: usdString(t.valueUsd) ?? "0",
    };
  });
}

export function mergePools(groups: LivePool[][]): LivePool[] {
  const byId = new Map<string, LivePool>();
  for (const group of groups) {
    for (const p of group) {
      const prev = byId.get(p.pairId);
      if (!prev) {
        byId.set(p.pairId, p);
        continue;
      }
      byId.set(p.pairId, {
        ...prev,
        ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== "")) as LivePool,
        base: { ...prev.base, ...p.base, symbol: p.base.symbol !== "UNKNOWN" ? p.base.symbol : prev.base.symbol },
        quote: { ...prev.quote, ...p.quote, symbol: p.quote.symbol !== "UNKNOWN" ? p.quote.symbol : prev.quote.symbol },
        source: `${prev.source}+${p.source}`,
        volume24hUsd: p.volume24hUsd ?? prev.volume24hUsd,
        liquidityUsd: p.liquidityUsd ?? prev.liquidityUsd,
        priceUsd: p.priceUsd ?? prev.priceUsd,
        change24h: p.change24h ?? prev.change24h,
      });
    }
  }
  return [...byId.values()];
}
