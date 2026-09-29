import { isUsdPegQuote } from "@/lib/discovery/pricing";
import {
  AVAILABILITY,
  LARGE_SWAP_MIN_SAMPLE,
  LARGE_SWAP_PERCENTILE,
  SOURCE_TYPE,
  type IntelWindowId,
} from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { absPlain, cmpSigned, humanizeRaw, inWindow, percentileThreshold, sumPlain, windowMs } from "../math";
import { walletLabel } from "../policy";
import type { DyorBundle, MarketActivity, RecentSwapFact } from "../types";

export function buildMarketActivity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  windowId: IntelWindowId,
  marketKey?: string | null,
): MarketActivity {
  const ms = windowMs(windowId);
  const swaps = bundle.swaps.filter((s) => {
    if (marketKey && s.marketKey !== marketKey) return false;
    return inWindow(s.timestamp, bundle.now, ms);
  });

  if (swaps.length === 0) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: `No indexed swaps were found in the ${windowId} window.`,
      window: windowId,
      swapCount: 0,
      buyCount: 0,
      sellCount: 0,
      unknownSideCount: 0,
      unclassifiedTraderCount: 0,
      volumeQuote: null,
      volumeUsd: null,
      largeSwaps: [],
      recentSwaps: [],
      evidenceIds: [],
      claims: [],
    };
  }

  const facts = swaps.map((swap) => toSwapFact(bundle, evidence, swap));
  const buyCount = facts.filter((s) => s.side === "BUY").length;
  const sellCount = facts.filter((s) => s.side === "SELL").length;
  const unknownSideCount = facts.filter((s) => s.side === "UNKNOWN").length;
  const unclassifiedTraderCount = facts.filter((s) => !s.trader).length;

  const quoteHuman = facts.map((s) => s.quoteAmountHuman).filter((v): v is string => Boolean(v));
  const volumeQuote = quoteHuman.length ? sumPlain(quoteHuman) : null;
  const usdParts = facts
    .map((s) => {
      const market = bundle.markets.find((m) => m.marketKey === s.marketKey);
      if (!market || !isUsdPegQuote(market.quoteAddress)) return null;
      return s.quoteAmountHuman;
    })
    .filter((v): v is string => Boolean(v));
  const volumeUsd = usdParts.length ? sumPlain(usdParts) : null;

  const sized = facts.filter((s) => s.side !== "UNKNOWN");
  const threshold =
    sized.length >= LARGE_SWAP_MIN_SAMPLE
      ? percentileThreshold(
          sized.map((s) => s.baseAmountHuman ?? absPlain(s.baseAmount)),
          LARGE_SWAP_PERCENTILE,
        )
      : null;
  const largeSwaps = threshold
    ? sized.filter((s) => cmpSigned(s.baseAmountHuman ?? absPlain(s.baseAmount), threshold) >= 0)
    : [];

  const ids = facts.flatMap((s) => s.evidenceIds);
  const claims = [
    linkClaim(`Observed ${facts.length} indexed swap(s) in the ${windowId} window.`, ids),
    linkClaim(`Observed ${buyCount} buy-side and ${sellCount} sell-side swap(s) where side was derivable.`, ids),
  ];
  if (volumeUsd) claims.push(linkClaim(`Available data shows indexed USD-peg quote volume of ${volumeUsd} in the ${windowId} window.`, ids));
  else if (volumeQuote) claims.push(linkClaim(`Available data shows indexed quote volume of ${volumeQuote} in the ${windowId} window. USD is not attached because a USD-peg quote was not available for every swap.`, ids));
  if (!threshold) {
    claims.push(
      linkClaim(
        `Large-swap classification is not available because fewer than ${LARGE_SWAP_MIN_SAMPLE} sided swaps were indexed in this window.`,
        ids,
      ),
    );
  } else {
    claims.push(linkClaim(`Observed ${largeSwaps.length} swap(s) at or above the ${LARGE_SWAP_PERCENTILE * 100}th percentile of window base size.`, ids));
  }

  return {
    availability: AVAILABILITY.AVAILABLE,
    window: windowId,
    swapCount: facts.length,
    buyCount,
    sellCount,
    unknownSideCount,
    unclassifiedTraderCount,
    volumeQuote,
    volumeUsd,
    largeSwaps,
    recentSwaps: facts.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 25),
    evidenceIds: ids,
    claims,
  };
}

function toSwapFact(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  swap: DyorBundle["swaps"][number],
): RecentSwapFact {
  const market = bundle.markets.find((m) => m.id === swap.marketId);
  const ev = evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    walletAddress: swap.trader ?? undefined,
    marketKey: swap.marketKey,
    txHash: swap.txHash,
    blockNumber: swap.blockNumber,
    timestamp: swap.timestamp,
    title: "Indexed swap",
    rawFact: `Swap ${swap.txHash} side=${swap.side} trader=${swap.trader ?? "unknown"} base=${swap.baseAmount} quote=${swap.quoteAmount} priceQuote=${swap.priceQuote}.`,
    structuredFact: {
      side: swap.side,
      trader: swap.trader,
      sender: swap.sender,
      baseAmount: swap.baseAmount,
      quoteAmount: swap.quoteAmount,
      priceQuote: swap.priceQuote,
      priceUsd: swap.priceUsd,
      marketKey: swap.marketKey,
    },
  });
  return {
    txHash: swap.txHash,
    timestamp: swap.timestamp,
    blockNumber: swap.blockNumber,
    marketKey: swap.marketKey,
    side: swap.side,
    trader: swap.trader,
    traderLabel: swap.trader ? walletLabel(swap.trader) : null,
    baseAmount: swap.baseAmount,
    baseAmountHuman: humanizeRaw(swap.baseAmount, bundle.asset?.decimals ?? 18),
    quoteAmount: swap.quoteAmount,
    quoteAmountHuman: humanizeRaw(swap.quoteAmount, market?.quoteDecimals ?? null),
    priceQuote: swap.priceQuote,
    priceUsd: swap.priceUsd,
    evidenceIds: [ev.id],
  };
}

