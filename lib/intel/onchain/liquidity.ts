import { AVAILABILITY, SOURCE_TYPE, type IntelWindowId } from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { absPlain, cmpSigned, inWindow, percentileThreshold, subPlainStr, windowMs } from "../math";
import type { DyorBundle, LiquidityActivity, LiquidityEventFact } from "../types";

export function buildLiquidityActivity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  windowId: IntelWindowId,
): LiquidityActivity {
  if (bundle.markets.length === 0) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: "No indexed markets were available for liquidity analysis.",
      window: windowId,
      currentLiquidity: [],
      additions: [],
      removals: [],
      largeChanges: [],
      newPools: [],
      inactiveMarkets: [],
      evidenceIds: [],
      claims: [],
    };
  }

  const ms = windowMs(windowId);
  const currentLiquidity = bundle.markets.map((market) => {
    const ev = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      marketKey: market.marketKey,
      title: "Current indexed liquidity",
      rawFact: `Market ${market.marketKey} liquidity=${market.liquidity ?? "null"} liquidityUsd=${market.liquidityUsd ?? "null"}.`,
      structuredFact: { liquidity: market.liquidity, liquidityUsd: market.liquidityUsd, status: market.status },
    });
    return {
      marketKey: market.marketKey,
      liquidity: market.liquidity,
      liquidityUsd: market.liquidityUsd,
      evidenceIds: [ev.id],
    };
  });

  const additions: LiquidityEventFact[] = [];
  const removals: LiquidityEventFact[] = [];
  const deltas: string[] = [];
  const events: LiquidityEventFact[] = [];

  const byMarket = new Map<string, DyorBundle["liquiditySnapshots"]>();
  for (const snap of bundle.liquiditySnapshots) {
    const list = byMarket.get(snap.marketKey) ?? [];
    list.push(snap);
    byMarket.set(snap.marketKey, list);
  }
  for (const [marketKey, snaps] of byMarket) {
    const ordered = snaps.slice().sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || Date.parse(a.timestamp) - Date.parse(b.timestamp));
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const cur = ordered[i]!;
      if (!inWindow(cur.timestamp, bundle.now, ms)) continue;
      const before = prev.liquidityUsd ?? prev.liquidity ?? prev.reserveQuote;
      const after = cur.liquidityUsd ?? cur.liquidity ?? cur.reserveQuote;
      if (before == null || after == null) continue;
      const direction = cmpSigned(after, before) > 0 ? "increase" : cmpSigned(after, before) < 0 ? "decrease" : "unchanged";
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        marketKey,
        blockNumber: cur.blockNumber,
        timestamp: cur.timestamp,
        title: "Liquidity snapshot change",
        rawFact: `Market ${marketKey} liquidity ${direction} from ${before} to ${after} at block ${cur.blockNumber}.`,
        structuredFact: { before, after, direction, source: cur.source },
      });
      const fact: LiquidityEventFact = {
        marketKey,
        timestamp: cur.timestamp,
        blockNumber: cur.blockNumber,
        direction,
        liquidityBefore: before,
        liquidityAfter: after,
        evidenceIds: [ev.id],
      };
      events.push(fact);
      deltas.push(absPlain(subPlainStr(after, before)));
      if (direction === "increase") additions.push(fact);
      if (direction === "decrease") removals.push(fact);
    }
  }

  const threshold = deltas.length >= 3 ? percentileThreshold(deltas.map((d) => absPlain(d)), 0.9) : null;
  const largeChanges = threshold
    ? events.filter((e) => e.liquidityBefore && e.liquidityAfter && cmpSigned(absPlain(subPlainStr(e.liquidityAfter, e.liquidityBefore)), threshold) >= 0)
    : [];

  const newPools = bundle.markets
    .filter((m) => inWindow(m.createdAt, bundle.now, ms))
    .map((m) => {
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        marketKey: m.marketKey,
        timestamp: m.createdAt,
        blockNumber: m.createdBlock,
        txHash: m.createdTxHash ?? undefined,
        title: "New indexed pool",
        rawFact: `Market ${m.marketKey} was first indexed at ${m.createdAt}.`,
        structuredFact: { createdAt: m.createdAt, createdBlock: m.createdBlock },
      });
      return { marketKey: m.marketKey, createdAt: m.createdAt, evidenceIds: [ev.id] };
    });

  const inactiveMarkets = bundle.markets
    .filter((m) => !m.lastSwapAt || !inWindow(m.lastSwapAt, bundle.now, ms))
    .map((m) => {
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        marketKey: m.marketKey,
        timestamp: m.lastSwapAt ?? undefined,
        title: "Market inactivity in window",
        rawFact: `No indexed swap for ${m.marketKey} in the ${windowId} window. lastSwapAt=${m.lastSwapAt ?? "null"}.`,
        structuredFact: { lastSwapAt: m.lastSwapAt, status: m.status },
      });
      return { marketKey: m.marketKey, lastSwapAt: m.lastSwapAt, evidenceIds: [ev.id] };
    });

  const ids = [
    ...currentLiquidity.flatMap((r) => r.evidenceIds),
    ...events.flatMap((e) => e.evidenceIds),
    ...newPools.flatMap((p) => p.evidenceIds),
    ...inactiveMarkets.flatMap((m) => m.evidenceIds),
  ];

  return {
    availability: AVAILABILITY.AVAILABLE,
    window: windowId,
    currentLiquidity,
    additions,
    removals,
    largeChanges,
    newPools,
    inactiveMarkets,
    evidenceIds: ids,
    claims: [
      linkClaim(`Observed indexed liquidity state for ${bundle.markets.length} market(s).`, currentLiquidity.flatMap((r) => r.evidenceIds)),
      linkClaim(
        events.length
          ? `Observed ${additions.length} liquidity increase(s) and ${removals.length} decrease(s) from snapshots in the ${windowId} window.`
          : `No evidence was found for snapshot-to-snapshot liquidity changes in the ${windowId} window.`,
        ids,
      ),
    ],
  };
}
