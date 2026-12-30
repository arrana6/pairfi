/** Indexed DEXOMO facts used by Pair Scout. This module does not read or write the chain. */

export type NativePairSignal = {
  pairId: string;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  status: string;
  isPrimary: boolean;
  volume24hUsd: string | null;
  tradeCount: number | null;
  buyCount: number | null;
  sellCount: number | null;
  priceUsd: string | null;
  launchPriceUsd: string | null;
  lastTradeAt: string | null;
  creator: string;
};

export type QuoteCandidate = {
  address: string;
  symbol: string;
  status: string;
  oracleStatus: string;
  type: string;
};

export function hasMeasurableActivity(pair: NativePairSignal): boolean {
  const volume = pair.volume24hUsd == null ? null : Number(pair.volume24hUsd);
  const volumeKnown = volume != null && Number.isFinite(volume);
  if (pair.tradeCount == null && pair.buyCount == null && pair.sellCount == null && !volumeKnown) return false;
  return (pair.tradeCount ?? 0) > 0 || (pair.buyCount ?? 0) > 0 || (pair.sellCount ?? 0) > 0 || (volumeKnown && volume > 0);
}
