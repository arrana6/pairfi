import type { PoolEvidence } from "@/lib/dexomo/records";

/**
 * Copies fields the existing market payload actually has.
 * Liquidity and price observation times are not on that payload, so they stay null.
 * Nulls fail closed in the eligibility checklist. This function does not fill them in.
 */
export type MarketEvidenceInput = {
  pairId: string;
  status: string;
  hidden: boolean;
  flagged: boolean;
  ammPool: string | null;
  liquidityUsd: string | null;
  priceUsd: string | null;
  lastTradeAt: string | null;
  base: { symbol: string };
  quote: {
    symbol: string;
    verificationLevel: string;
    status: string;
    oracleStatus: string;
  };
  dataSource?: "indexer" | "live" | string;
};

export type MarketEvidenceMeta = {
  generatedAt: string | null;
  sources: string[];
  chainId: number | null;
};

export function emptyEvidence(pairId: string | null, lookupFailure: string | null): PoolEvidence {
  return {
    pairId,
    chainId: null,
    poolAddress: null,
    status: null,
    hidden: null,
    flagged: null,
    quoteVerification: null,
    quoteStatus: null,
    oracleStatus: null,
    liquidityUsd: null,
    liquidityObservedAt: null,
    priceUsd: null,
    priceObservedAt: null,
    lastTradeAt: null,
    fetchedAt: null,
    source: null,
    baseDecimals: null,
    baseSymbol: null,
    quoteSymbol: null,
    lookupFailure,
  };
}

export function evidenceFromMarket(market: MarketEvidenceInput, meta: MarketEvidenceMeta): PoolEvidence {
  const source = market.dataSource ?? (meta.sources.length ? meta.sources.join(",") : null);
  return {
    pairId: market.pairId,
    chainId: meta.chainId,
    poolAddress: market.ammPool,
    status: market.status,
    hidden: market.hidden,
    flagged: market.flagged,
    quoteVerification: market.quote.verificationLevel,
    quoteStatus: market.quote.status,
    oracleStatus: market.quote.oracleStatus,
    liquidityUsd: market.liquidityUsd,
    liquidityObservedAt: null,
    priceUsd: market.priceUsd,
    priceObservedAt: null,
    lastTradeAt: market.lastTradeAt,
    fetchedAt: meta.generatedAt,
    source,
    baseDecimals: null,
    baseSymbol: market.base.symbol,
    quoteSymbol: market.quote.symbol,
    lookupFailure: null,
  };
}
