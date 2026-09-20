import type { PublicClient } from "viem";
import { ROBINHOOD_V4_VENUE } from "./constants";
import type { DiscoveryEngine } from "./engine";
import { STATE_VIEW_ABI, V2_PAIR_ABI } from "./events";
import { decideBaseQuote } from "./identity";
import {
  canonicalQuoteUsd,
  quotePerBaseFromAmounts,
  quotePerBaseFromSqrt,
  usdFromQuotePrice,
} from "./pricing";
import { persistMarketEnrich } from "./persist";
import { withRpcRetry } from "./rpc";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord } from "./types";

const ENRICH_CONCURRENCY = 8;

export async function enrichMarketCatalog(
  engine: DiscoveryEngine,
  client: PublicClient,
  opts: { persist?: boolean; limit?: number } = {},
): Promise<{ updated: number; failed: number }> {
  const markets = engine.store.listMarkets().filter((m) => m.venueId === "uniswap-v4" || m.venueId === "uniswap-v2");
  const slice = opts.limit != null ? markets.slice(0, opts.limit) : markets;
  let updated = 0;
  let failed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < slice.length) {
      const idx = cursor;
      cursor += 1;
      const market = slice[idx];
      try {
        const next = await enrichOneMarket(engine, client, market);
        if (next) {
          engine.store.upsertMarket(next);
          if (opts.persist !== false) await persistMarketEnrich(next);
          updated += 1;
        }
      } catch {
        failed += 1;
      }
    }
  }

  const workers = Array.from({ length: Math.min(ENRICH_CONCURRENCY, Math.max(slice.length, 1)) }, () => worker());
  await Promise.all(workers);
  return { updated, failed };
}

async function enrichOneMarket(
  engine: DiscoveryEngine,
  client: PublicClient,
  market: DiscoveryMarketRecord,
): Promise<DiscoveryMarketRecord | null> {
  const asset0 = engine.store.getAsset(`${market.chainId}:${market.currency0}`);
  const asset1 = engine.store.getAsset(`${market.chainId}:${market.currency1}`);
  if (!asset0 || !asset1) return null;
  const decision = decideBaseQuote(market.currency0 as `0x${string}`, market.currency1 as `0x${string}`);
  if (market.venueId === "uniswap-v4") {
    return enrichV4(engine, client, market, asset0, asset1, decision.baseIsCurrency0);
  }
  if (market.venueId === "uniswap-v2" && market.poolAddress) {
    return enrichV2(engine, client, market, asset0, asset1, decision.baseIsCurrency0);
  }
  return null;
}

async function enrichV4(
  engine: DiscoveryEngine,
  client: PublicClient,
  market: DiscoveryMarketRecord,
  asset0: DiscoveryAssetRecord,
  asset1: DiscoveryAssetRecord,
  baseIsCurrency0: boolean,
): Promise<DiscoveryMarketRecord | null> {
  const [slot0, liquidity] = await Promise.all([
    withRpcRetry(() =>
      client.readContract({
        address: ROBINHOOD_V4_VENUE.stateView,
        abi: STATE_VIEW_ABI,
        functionName: "getSlot0",
        args: [market.poolId as `0x${string}`],
      }),
    ),
    withRpcRetry(() =>
      client.readContract({
        address: ROBINHOOD_V4_VENUE.stateView,
        abi: STATE_VIEW_ABI,
        functionName: "getLiquidity",
        args: [market.poolId as `0x${string}`],
      }),
    ),
  ]);
  const sqrtPriceX96 = slot0[0];
  const tick = Number(slot0[1]);
  const priceQuote =
    asset0.decimals != null && asset1.decimals != null
      ? quotePerBaseFromSqrt({
          sqrtPriceX96,
          decimals0: asset0.decimals,
          decimals1: asset1.decimals,
          baseIsCurrency0,
        })
      : null;
  const quote = baseIsCurrency0 ? asset1 : asset0;
  const priceUsd = usdFromQuotePrice(priceQuote, canonicalQuoteUsd(quote.normalizedAddress, engine.ethUsdPrice()));
  return {
    ...market,
    sqrtPriceX96: sqrtPriceX96.toString(),
    tick,
    liquidity: liquidity.toString(),
    priceQuote: priceQuote ?? market.priceQuote,
    priceUsd: priceUsd ?? market.priceUsd,
  };
}

async function enrichV2(
  engine: DiscoveryEngine,
  client: PublicClient,
  market: DiscoveryMarketRecord,
  asset0: DiscoveryAssetRecord,
  asset1: DiscoveryAssetRecord,
  baseIsCurrency0: boolean,
): Promise<DiscoveryMarketRecord | null> {
  const reserves = await withRpcRetry(() =>
    client.readContract({
      address: market.poolAddress as `0x${string}`,
      abi: V2_PAIR_ABI,
      functionName: "getReserves",
    }),
  );
  const reserve0 = reserves[0];
  const reserve1 = reserves[1];
  const baseReserve = baseIsCurrency0 ? reserve0 : reserve1;
  const quoteReserve = baseIsCurrency0 ? reserve1 : reserve0;
  const base = baseIsCurrency0 ? asset0 : asset1;
  const quote = baseIsCurrency0 ? asset1 : asset0;
  const priceQuote =
    base.decimals != null && quote.decimals != null
      ? quotePerBaseFromAmounts({
          baseAmount: baseReserve,
          quoteAmount: quoteReserve,
          baseDecimals: base.decimals,
          quoteDecimals: quote.decimals,
        })
      : null;
  const priceUsd = usdFromQuotePrice(priceQuote, canonicalQuoteUsd(quote.normalizedAddress, engine.ethUsdPrice()));
  return {
    ...market,
    liquidity: (reserve0 + reserve1).toString(),
    priceQuote: priceQuote ?? market.priceQuote,
    priceUsd: priceUsd ?? market.priceUsd,
  };
}
