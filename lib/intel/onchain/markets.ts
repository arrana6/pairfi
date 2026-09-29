import { AVAILABILITY, SOURCE_TYPE } from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { cmpSigned, humanizeRaw, inWindow, parseWindowId, sumPlain, windowMs } from "../math";
import type { DyorBundle, MarketIntelRow, MarketSummary } from "../types";
import { isUsdPegQuote } from "@/lib/discovery/pricing";

export function buildMarketSummary(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  windowId = parseWindowId(undefined),
): MarketSummary {
  if (bundle.markets.length === 0) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: "No indexed markets were found for this token.",
      marketCount: 0,
      markets: [],
      strongestByWindowVolume: null,
      strongestByLiquidity: null,
      evidenceIds: [],
      claims: [],
    };
  }

  const now = bundle.now;
  const ms = windowMs(windowId);
  const rows: MarketIntelRow[] = bundle.markets.map((market) => {
    const windowSwaps = bundle.swaps.filter((s) => s.marketId === market.id && inWindow(s.timestamp, now, ms));
    const volumeQuoteRaw = sumPlain(windowSwaps.map((s) => s.quoteAmount));
    const volumeQuote = humanizeRaw(volumeQuoteRaw, market.quoteDecimals);
    const volumeUsd = market.quoteAddress && isUsdPegQuote(market.quoteAddress) ? volumeQuote : null;
    const ev = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: market.chainId,
      tokenAddress: bundle.tokenAddress,
      marketKey: market.marketKey,
      blockNumber: market.createdBlock,
      timestamp: market.createdAt,
      txHash: market.createdTxHash ?? undefined,
      title: `Indexed market ${market.marketKey}`,
      rawFact: `Market ${market.marketKey} venue=${market.venueId} quote=${market.quoteAddress} pool=${market.poolId} createdBlock=${market.createdBlock} tradeCount=${market.tradeCount}.`,
      structuredFact: {
        marketKey: market.marketKey,
        venueId: market.venueId,
        poolId: market.poolId,
        poolAddress: market.poolAddress,
        priceQuote: market.priceQuote,
        priceUsd: market.priceUsd,
        liquidity: market.liquidity,
        liquidityUsd: market.liquidityUsd,
        tradeCount: market.tradeCount,
        tradesInWindow: windowSwaps.length,
        volumeQuote,
        volumeUsd,
      },
    });
    return {
      marketKey: market.marketKey,
      chainId: market.chainId,
      venueId: market.venueId,
      venueName: market.venueName,
      classification: market.classification,
      quoteAddress: market.quoteAddress,
      quoteSymbol: market.quoteSymbol,
      poolId: market.poolId,
      poolAddress: market.poolAddress,
      priceQuote: market.priceQuote,
      priceUsd: market.priceUsd,
      liquidity: market.liquidity,
      liquidityUsd: market.liquidityUsd,
      volumeQuote,
      volumeUsd,
      tradeCount: market.tradeCount,
      tradesInWindow: windowSwaps.length,
      createdBlock: market.createdBlock,
      createdAt: market.createdAt,
      ageSeconds: Math.max(0, Math.floor((now.getTime() - Date.parse(market.createdAt)) / 1000)),
      status: market.status,
      evidenceIds: [ev.id],
    };
  });

  const withVolume = rows.filter((r) => r.volumeQuote && cmpSigned(r.volumeQuote, "0") > 0);
  const strongestByWindowVolume = withVolume.sort((a, b) => cmpSigned(b.volumeQuote ?? "0", a.volumeQuote ?? "0"))[0]?.marketKey ?? null;
  const withLiq = rows.filter((r) => r.liquidityUsd || r.liquidity);
  const strongestByLiquidity =
    withLiq.sort((a, b) => cmpSigned(b.liquidityUsd ?? b.liquidity ?? "0", a.liquidityUsd ?? a.liquidity ?? "0"))[0]?.marketKey ??
    null;

  const ids = rows.flatMap((r) => r.evidenceIds);
  const claims = [
    linkClaim(`PairFi found ${rows.length} indexed market(s) for this token.`, ids),
  ];
  if (strongestByWindowVolume) {
    claims.push(linkClaim(`Available data shows the highest indexed ${windowId} quote volume on ${strongestByWindowVolume}.`, ids));
  }
  if (strongestByLiquidity) {
    claims.push(linkClaim(`Available data shows the highest indexed liquidity on ${strongestByLiquidity}.`, ids));
  }

  return {
    availability: AVAILABILITY.AVAILABLE,
    marketCount: rows.length,
    markets: rows,
    strongestByWindowVolume,
    strongestByLiquidity,
    evidenceIds: ids,
    claims,
  };
}
