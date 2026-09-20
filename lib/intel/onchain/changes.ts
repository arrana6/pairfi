import {
  AVAILABILITY,
  CHANGE_WINDOWS,
  LARGE_SWAP_MIN_SAMPLE,
  LARGE_SWAP_PERCENTILE,
  SOURCE_TYPE,
  type ChangeWindowId,
} from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { cmpSigned, deltaValue, humanizeRaw, inRange, pctChange, percentileThreshold, sumPlain, windowMs } from "../math";
import type { ChangeMetric, DeveloperActivity, DyorBundle, RecentChanges, WalletActivity, WindowChangeSet } from "../types";

export function buildRecentChanges(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  walletsByWindow: Partial<Record<ChangeWindowId, WalletActivity>>,
  developerByWindow: Partial<Record<ChangeWindowId, DeveloperActivity>>,
): RecentChanges {
  const windows = CHANGE_WINDOWS.map((window) =>
    buildWindowChange(bundle, evidence, window, walletsByWindow[window], developerByWindow[window]),
  ).filter((row): row is WindowChangeSet => Boolean(row));

  if (windows.length === 0) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: "No comparable indexed metrics were available for 1h/6h/24h windows.",
      windows: [],
      claims: [],
    };
  }

  return {
    availability: AVAILABILITY.AVAILABLE,
    windows,
    claims: windows.flatMap((w) => {
      const ids = w.evidenceIds;
      return [linkClaim(`Compared the last ${w.window} against the previous equal window using indexed data only.`, ids)];
    }),
  };
}

function buildWindowChange(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  window: ChangeWindowId,
  wallets?: WalletActivity,
  developer?: DeveloperActivity,
): WindowChangeSet | null {
  const now = bundle.now;
  const ms = windowMs(window);
  const currentStart = new Date(now.getTime() - ms);
  const previousStart = new Date(now.getTime() - 2 * ms);
  const currentEnd = new Date(now.getTime() + 1);
  const currentSwaps = bundle.swaps.filter((s) => inRange(s.timestamp, currentStart, currentEnd));
  const previousSwaps = bundle.swaps.filter((s) => inRange(s.timestamp, previousStart, currentStart));
  const set: WindowChangeSet = {
    window,
    comparedTo: "previous_equal_window",
    evidenceIds: [],
  };

  const ev = evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    timestamp: now.toISOString(),
    title: `What-changed ${window}`,
    rawFact: `Compared ${window} current swaps=${currentSwaps.length} previous swaps=${previousSwaps.length}. Causation is not inferred.`,
    structuredFact: {
      window,
      currentStart: currentStart.toISOString(),
      previousStart: previousStart.toISOString(),
      currentSwaps: currentSwaps.length,
      previousSwaps: previousSwaps.length,
    },
  });
  set.evidenceIds.push(ev.id);

  const currentVolume = volumeQuote(bundle, currentSwaps);
  const previousVolume = volumeQuote(bundle, previousSwaps);
  if (currentVolume != null && previousVolume != null) {
    set.volumeChange = metric(currentVolume, previousVolume, [ev.id]);
  }

  const currentLiq = latestLiquidity(bundle, currentStart, now);
  const previousLiq = latestLiquidity(bundle, previousStart, currentStart);
  if (currentLiq != null && previousLiq != null) {
    set.liquidityChange = metric(currentLiq, previousLiq, [ev.id]);
  }

  if (currentSwaps.length > 0 || previousSwaps.length > 0) {
    set.tradeCountChange = metric(currentSwaps.length, previousSwaps.length, [ev.id]);
  }

  const currentPrice = lastPrice(bundle, currentSwaps, currentStart, now);
  const previousPrice = lastPrice(bundle, previousSwaps, previousStart, currentStart);
  if (currentPrice != null && previousPrice != null) {
    set.priceChange = metric(currentPrice, previousPrice, [ev.id]);
  }

  const newCurrent = bundle.markets.filter((m) => inRange(m.createdAt, currentStart, now)).length;
  const newPrevious = bundle.markets.filter((m) => inRange(m.createdAt, previousStart, currentStart)).length;
  if (bundle.markets.length > 0) {
    set.newMarkets = metric(newCurrent, newPrevious, [ev.id]);
  }

  if (wallets?.largeBuyerCount != null) {
    const prevLarge = largeCount(bundle, previousSwaps, "BUY");
    if (prevLarge != null) set.largeBuyerCount = metric(wallets.largeBuyerCount, prevLarge, [ev.id]);
  }
  if (wallets?.largeSellerCount != null) {
    const prevLarge = largeCount(bundle, previousSwaps, "SELL");
    if (prevLarge != null) set.largeSellerCount = metric(wallets.largeSellerCount, prevLarge, [ev.id]);
  }
  if (developer && developer.availability === AVAILABILITY.AVAILABLE) {
    const prevDev = previousDeveloperCount(bundle, developer.address, previousStart, currentStart);
    set.deployerActivityCount = metric(developer.observedSwaps, prevDev, [ev.id]);
  }

  const included = [
    set.volumeChange,
    set.liquidityChange,
    set.tradeCountChange,
    set.priceChange,
    set.newMarkets,
    set.largeBuyerCount,
    set.largeSellerCount,
    set.deployerActivityCount,
  ].filter(Boolean);
  return included.length ? set : null;
}

function metric(current: string | number, previous: string | number, evidenceIds: string[]): ChangeMetric {
  return {
    current,
    previous,
    delta: deltaValue(current, previous),
    pct: pctChange(current, previous),
    evidenceIds,
  };
}

function volumeQuote(bundle: DyorBundle, swaps: DyorBundle["swaps"]): string | null {
  if (swaps.length === 0) return "0";
  const parts: string[] = [];
  for (const swap of swaps) {
    const market = bundle.markets.find((m) => m.id === swap.marketId);
    const human = humanizeRaw(swap.quoteAmount, market?.quoteDecimals ?? null);
    if (!human) return null;
    parts.push(human);
  }
  return sumPlain(parts);
}

function latestLiquidity(bundle: DyorBundle, start: Date, end: Date): string | null {
  const snaps = bundle.liquiditySnapshots
    .filter((s) => inRange(s.timestamp, start, end) && (s.liquidityUsd || s.liquidity))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  if (snaps[0]) return snaps[0].liquidityUsd ?? snaps[0].liquidity;
  if (end.getTime() >= bundle.now.getTime() - 1000) {
    const current = bundle.markets.map((m) => m.liquidityUsd ?? m.liquidity).filter((v): v is string => Boolean(v));
    return current.length ? sumPlain(current) : null;
  }
  return null;
}

function lastPrice(bundle: DyorBundle, swaps: DyorBundle["swaps"], start: Date, end: Date): string | null {
  const sided = swaps.filter((s) => s.priceQuote).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  if (sided[0]) return sided[0].priceQuote;
  const candles = bundle.candles
    .filter((c) => inRange(c.openTime, start, end))
    .sort((a, b) => Date.parse(b.openTime) - Date.parse(a.openTime));
  return candles[0]?.close ?? null;
}

function largeCount(bundle: DyorBundle, swaps: DyorBundle["swaps"], side: "BUY" | "SELL"): number | null {
  const sized = swaps.filter((s) => s.side === side);
  if (sized.length < LARGE_SWAP_MIN_SAMPLE) return null;
  const decimals = bundle.asset?.decimals ?? 18;
  const sizes = sized.map((s) => humanizeRaw(s.baseAmount, decimals) ?? s.baseAmount);
  const threshold = percentileThreshold(sizes, LARGE_SWAP_PERCENTILE);
  if (!threshold) return null;
  const wallets = new Set<string>();
  for (const swap of sized) {
    if (!swap.trader) continue;
    const human = humanizeRaw(swap.baseAmount, decimals) ?? swap.baseAmount;
    if (cmpSigned(human, threshold) >= 0) wallets.add(swap.trader.toLowerCase());
  }
  return wallets.size;
}

function previousDeveloperCount(bundle: DyorBundle, address: string | null, start: Date, end: Date): number {
  if (!address) return 0;
  return bundle.swaps.filter((s) => {
    const involved = s.trader?.toLowerCase() === address || s.sender?.toLowerCase() === address;
    return involved && inRange(s.timestamp, start, end);
  }).length;
}
