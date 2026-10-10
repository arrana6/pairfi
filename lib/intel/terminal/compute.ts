import { EvidenceBag } from "@/lib/intel/evidence";
import { marketKey } from "@/lib/discovery/identity";
import { calculate, compare, derived, metric, sum } from "./metrics";
import { INTELLIGENCE_WINDOWS, WINDOW_METRICS, type HistoryFact, type IntelligenceInput, type IntelligenceMetric, type MarketIntelligence, type WindowIntelligence, type WindowMetrics, type WindowSummary } from "./types";

const BASELINE_WINDOWS = 4;
const units: Record<(typeof WINDOW_METRICS)[number], string> = {
  priceUsd: "USD", priceQuote: "quote", volumeUsd: "USD", volumeQuote: "quote", buys: "swap_events", sells: "swap_events", transactions: "swap_events",
  uniqueTraders: "wallets", uniqueBuyers: "wallets", holders: "wallets", walletInflow: "token_raw", walletOutflow: "token_raw",
  priceDeltaPct: "percent", priceQuoteDeltaPct: "percent", liquidityDeltaPct: "percent", holderGrowth: "wallets", holderGrowthPct: "percent",
  volumeVelocity: "USD/minute", volumeQuoteVelocity: "quote/minute", buySellImbalance: "percent", trendPersistence: "ratio", volatility: "percent",
};

/** Pure read model. Window ends are exclusive; only closed, aligned buckets are compared. */
export function buildMarketIntelligence(input: IntelligenceInput): MarketIntelligence {
  const { pool, asset, catalog, history, now } = input;
  const key = marketKey(pool.chainId, pool.venue, pool.poolId);
  const quoteSide = asset.token.toLowerCase() === pool.quoteToken.toLowerCase();
  const bag = new EvidenceBag();
  const evidenceByKey = new Map<string, string>();
  function evidence(row: HistoryFact, fact: Record<string, unknown>): string {
    const identity = `${key}:${row.source}:${row.id}`;
    const existing = evidenceByKey.get(identity);
    if (existing) return existing;
    const id = bag.indexFact({ sourceType: "PAIRFI_INDEX", chainId: pool.chainId, tokenAddress: asset.token, marketKey: key,
      timestamp: row.timestamp, rawFact: row.source, structuredFact: { ...fact, recordId: row.id, completeness: row.completeness } }).id;
    evidenceByKey.set(identity, id);
    return id;
  }
  const missing = (unit: string, reason?: string) => metric(null, unit, now, null, [], false, reason);
  const candleRows = [...new Map(history.candles.map(row => [`${row.intervalMs}:${row.timestamp}`, row])).values()]
    .filter(row => Date.parse(row.timestamp) < now.getTime()).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const snapshots = [...history.snapshots].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || Number(a.completeness === "complete") - Number(b.completeness === "complete"));
  const holders = [...catalog.holderSnapshots, ...(history.holderSnapshots ?? [])].filter(row => row.chainId === asset.chainId && row.tokenAddress.toLowerCase() === asset.token.toLowerCase())
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt) || Number(a.completeness === "complete") - Number(b.completeness === "complete"));
  const trades = [...new Map(history.trades.map(row => [`${row.txHash.toLowerCase()}:${row.logIndex}`, row])).values()];
  const transfers = [...new Map(catalog.transfers.filter(row => row.chainId === asset.chainId && row.tokenAddress.toLowerCase() === asset.token.toLowerCase())
    .map(row => [`${row.txHash.toLowerCase()}:${row.logIndex}`, row])).values()];
  const inRange = (timestamp: string, start: number, end: number) => Date.parse(timestamp) >= start && Date.parse(timestamp) < end;
  const factMetric = (value: string | number | null, unit: string, row: HistoryFact, fact: Record<string, unknown>, asOf = row.timestamp) =>
    metric(value, unit, now, asOf, [evidence(row, fact)], row.completeness !== "complete");
  function snapshot(at: number, tolerance: number, field: "priceUsd" | "liquidityUsd") {
    const row = snapshots.filter(row => Date.parse(row.timestamp) <= at && Date.parse(row.timestamp) >= at - tolerance).at(-1);
    return row ? factMetric(quoteSide && field === "priceUsd" ? null : row[field], "USD", row, { ...row }) : missing("USD", "NO_BOUNDARY_SNAPSHOT");
  }
  function holder(at: number, tolerance: number) {
    const row = holders.filter(row => Date.parse(row.capturedAt) <= at && Date.parse(row.capturedAt) >= at - tolerance).at(-1);
    return row ? factMetric(row.holderCount, "wallets", { id: `${row.tokenAddress}:${row.capturedAt}`, timestamp: row.capturedAt, source: row.source ?? "HolderSnapshot", completeness: row.completeness }, { ...row }) : missing("wallets", "NO_BOUNDARY_HOLDER_SNAPSHOT");
  }
  function summary(start: number, end: number, interval: number): WindowSummary {
    const metrics = Object.fromEntries(WINDOW_METRICS.map(name => [name, missing(units[name])])) as WindowMetrics;
    const rows = candleRows.filter(row => row.intervalMs === interval && inRange(row.timestamp, start, end));
    const contiguous = rows.length === (end - start) / interval && rows.every((row, i) => Date.parse(row.timestamp) === start + i * interval);
    const partial = rows.some(row => row.completeness !== "complete");
    const asOf = new Date(end).toISOString();
    const ids = rows.length ? [evidence({ id: `${interval}:${start}:${end}`, timestamp: asOf, source: "CandleWindow", completeness: partial ? "partial" : "complete" },
      { start: new Date(start).toISOString(), end: asOf, intervalMs: interval, contiguous, records: rows })] : [];
    const total = (field: "volumeUsd" | "volumeQuote" | "buys" | "sells" | "transactions", unit: string) => {
      const values = rows.map(row => row[field]);
      return metric(contiguous && values.every(value => value != null && Number.isFinite(Number(value)) && Number(value) >= 0) ? sum(values.map(String)) : null,
        unit, now, asOf, ids, partial, "MISSING_BUCKETS_OR_FIELD");
    };
    metrics.volumeUsd = total("volumeUsd", "USD");
    metrics.volumeQuote = total("volumeQuote", `quote:${pool.quoteToken}`);
    metrics.buys = total(quoteSide ? "sells" : "buys", "swap_events");
    metrics.sells = total(quoteSide ? "buys" : "sells", "swap_events");
    metrics.transactions = total("transactions", "swap_events");
    const open = contiguous && !quoteSide && rows[0]?.openUsd != null ? metric(rows[0].openUsd, "USD", now, new Date(start).toISOString(), ids, partial) : snapshot(start, interval, "priceUsd");
    metrics.priceUsd = contiguous && !quoteSide ? metric(rows.at(-1)?.closeUsd, "USD", now, asOf, ids, partial) : snapshot(end, interval, "priceUsd");
    metrics.priceDeltaPct = compare(metrics.priceUsd, open, now).percent;
    const openQuote = metric(contiguous && !quoteSide ? rows[0]?.openQuote : null, `quote:${pool.quoteToken}`, now, new Date(start).toISOString(), ids, partial);
    metrics.priceQuote = metric(contiguous && !quoteSide ? rows.at(-1)?.closeQuote : null, `quote:${pool.quoteToken}`, now, asOf, ids, partial);
    metrics.priceQuoteDeltaPct = compare(metrics.priceQuote, openQuote, now).percent;
    metrics.liquidityDeltaPct = compare(snapshot(end, interval, "liquidityUsd"), snapshot(start, interval, "liquidityUsd"), now).percent;
    metrics.holders = holder(end, interval);
    const holderChange = compare(metrics.holders, holder(start, interval), now);
    metrics.holderGrowth = holderChange.delta;
    metrics.holderGrowthPct = holderChange.percent;
    metrics.volumeVelocity = derived(metrics.volumeUsd.value == null ? null : calculate(metrics.volumeUsd.value, String((end - start) / 60_000), "divide"), "USD/minute", [metrics.volumeUsd], now);
    metrics.volumeQuoteVelocity = derived(metrics.volumeQuote.value == null ? null : calculate(metrics.volumeQuote.value, String((end - start) / 60_000), "divide"), `quote:${pool.quoteToken}/minute`, [metrics.volumeQuote], now);
    const windowTrades = trades.filter(row => inRange(row.timestamp, start, end));
    // Exact event totals can prove the page covers this window even if its wider history was truncated.
    const covered = (history.tradeCoverage != null && Date.parse(history.tradeCoverage.start) <= start && Date.parse(history.tradeCoverage.end) >= end)
      || (metrics.transactions.availability === "available" && Number(metrics.transactions.value) === windowTrades.length);
    const traderIds = windowTrades.map(row => evidence(row, { ...row }));
    const traderKnown = windowTrades.every(row => row.trader != null);
    if (covered && traderKnown && (traderIds.length > 0 || metrics.transactions.value === "0")) {
      metrics.uniqueTraders = metric(new Set(windowTrades.map(row => row.trader!.toLowerCase())).size, "wallets", now, asOf, [...traderIds, ...metrics.transactions.evidenceIds]);
      const directionsKnown = windowTrades.every(row => row.side === "BUY" || row.side === "SELL");
      metrics.uniqueBuyers = metric(directionsKnown ? new Set(windowTrades.filter(row => row.side === (quoteSide ? "SELL" : "BUY")).map(row => row.trader!.toLowerCase())).size : null, "wallets", now, asOf, [...traderIds, ...metrics.transactions.evidenceIds]);
      if (directionsKnown) {
        if (metrics.buys.value == null) metrics.buys = metric(windowTrades.filter(row => row.side === (quoteSide ? "SELL" : "BUY")).length, "swap_events", now, asOf, [...traderIds, ...metrics.transactions.evidenceIds]);
        if (metrics.sells.value == null) metrics.sells = metric(windowTrades.filter(row => row.side === (quoteSide ? "BUY" : "SELL")).length, "swap_events", now, asOf, [...traderIds, ...metrics.transactions.evidenceIds]);
      }
    }
    const buys = metrics.buys.value, sells = metrics.sells.value;
    const count = buys != null && sells != null ? calculate(buys, sells, "add") : null;
    const imbalance = count != null && Number(count) > 0 ? calculate(calculate(calculate(buys!, sells!, "subtract")!, count, "divide")!, "0.01", "divide") : null;
    metrics.buySellImbalance = derived(imbalance, "percent", [metrics.buys, metrics.sells], now, "NO_DIRECTIONAL_TRADES");
    // Gross token flow across this pool's boundary. Wallet-to-wallet transfers, mint/burn and self transfers are not market flows.
    if (pool.poolAddress) {
      const address = pool.poolAddress.toLowerCase();
      const zero = "0x0000000000000000000000000000000000000000";
      const rows = transfers.filter(row => inRange(row.timestamp, start, end) && row.from.toLowerCase() !== row.to.toLowerCase() && row.from.toLowerCase() !== zero && row.to.toLowerCase() !== zero);
      for (const [field, direction] of [["walletInflow", "from"], ["walletOutflow", "to"]] as const) {
        const flows = rows.filter(row => row[direction].toLowerCase() === address);
        metrics[field] = metric(flows.length ? sum(flows.map(row => row.amount)) : null, "token_raw", now, asOf,
          flows.map(row => evidence({ id: `${row.txHash}:${row.logIndex}`, timestamp: row.timestamp, source: "TokenTransfer", completeness: "partial" }, { ...row })), true, "BOUNDED_TRANSFER_SAMPLE");
      }
    }
    if (contiguous && !quoteSide && rows.length >= 3 && rows.every(row => Number(row.openUsd) > 0 && Number(row.closeUsd) > 0)) {
      const returns = rows.map(row => Math.log(Number(row.closeUsd) / Number(row.openUsd)));
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      metrics.volatility = metric(Math.sqrt(returns.reduce((a, b) => a + (b - mean) ** 2, 0) / returns.length) * 100, "percent", now, asOf, ids, partial);
      metrics.trendPersistence = metric(Math.abs(returns.reduce((a, b) => a + Math.sign(b), 0)) / returns.length, "ratio", now, asOf, ids, partial);
    }
    return { start: new Date(start).toISOString(), end: asOf, metrics };
  }
  const windows = {} as MarketIntelligence["windows"];
  const whyNow: MarketIntelligence["whyNow"] = [];
  for (const name of Object.keys(INTELLIGENCE_WINDOWS) as Array<keyof typeof INTELLIGENCE_WINDOWS>) {
    const duration = INTELLIGENCE_WINDOWS[name];
    const interval = duration < INTELLIGENCE_WINDOWS["6h"] ? 300_000 : 3_600_000;
    const end = Math.floor(now.getTime() / interval) * interval;
    const current = summary(end - duration, end, interval);
    const prior = Array.from({ length: BASELINE_WINDOWS }, (_, i) => summary(end - duration * (i + 2), end - duration * (i + 1), interval));
    const previous = prior[0];
    const baselineMetrics = {} as WindowMetrics;
    const vsPrevious = {} as WindowIntelligence["vsPrevious"];
    const vsBaseline = {} as WindowIntelligence["vsBaseline"];
    for (const field of WINDOW_METRICS) {
      const values = prior.map(row => row.metrics[field]);
      baselineMetrics[field] = derived(values.every(m => m.value != null) ? calculate(sum(values.map(m => m.value!))!, String(BASELINE_WINDOWS), "divide") : null, current.metrics[field].unit, values, now, "INSUFFICIENT_BASELINE_WINDOWS");
      vsPrevious[field] = compare(current.metrics[field], previous.metrics[field], now);
      vsBaseline[field] = compare(current.metrics[field], baselineMetrics[field], now);
    }
    const baselineVolumes = prior.map(row => Number(row.metrics.volumeUsd.value));
    const mean = baselineVolumes.reduce((a, b) => a + b, 0) / BASELINE_WINDOWS;
    const deviation = Math.sqrt(baselineVolumes.reduce((a, b) => a + (b - mean) ** 2, 0) / BASELINE_WINDOWS);
    const anomalyScore = derived(deviation > 0 && current.metrics.volumeUsd.value != null ? (Number(current.metrics.volumeUsd.value) - mean) / deviation : null,
      "volume_z_score", [current.metrics.volumeUsd, ...prior.map(row => row.metrics.volumeUsd)], now, "INSUFFICIENT_OR_CONSTANT_BASELINE");
    windows[name] = { current, previous, baseline: { start: prior.at(-1)!.start, end: previous.end, windows: BASELINE_WINDOWS, metrics: baselineMetrics }, vsPrevious, vsBaseline,
      volumeAcceleration: derived(vsPrevious.volumeVelocity.delta.value == null ? null : calculate(vsPrevious.volumeVelocity.delta.value, String(duration / 60_000), "divide"), "USD/minute^2", [current.metrics.volumeVelocity, previous.metrics.volumeVelocity], now),
      transactionAcceleration: derived(vsPrevious.transactions.delta.value == null ? null : calculate(vsPrevious.transactions.delta.value, String((duration / 60_000) ** 2), "divide"), "swap_events/minute^2", [current.metrics.transactions, previous.metrics.transactions], now),
      uniqueTraderGrowth: vsPrevious.uniqueTraders.percent, anomalyScore };
    const addWhy = (kind: MarketIntelligence["whyNow"][number]["kind"], operands: Record<string, IntelligenceMetric>) => {
      if (Object.values(operands).every(m => m.availability === "available")) whyNow.push({ kind, window: name, operands, evidenceIds: [...new Set(Object.values(operands).flatMap(m => m.evidenceIds))] });
    };
    if (vsPrevious.volumeUsd.ratio.value != null) addWhy("window_comparison", { current: current.metrics.volumeUsd, previous: previous.metrics.volumeUsd, ratio: vsPrevious.volumeUsd.ratio });
    else if (vsPrevious.volumeQuote.ratio.value != null) addWhy("window_comparison", { current: current.metrics.volumeQuote, previous: previous.metrics.volumeQuote, ratio: vsPrevious.volumeQuote.ratio });
    if (Number(current.metrics.priceDeltaPct.value) > 0 && Number(current.metrics.liquidityDeltaPct.value) < 0) addWhy("price_liquidity_divergence", { priceDeltaPct: current.metrics.priceDeltaPct, liquidityDeltaPct: current.metrics.liquidityDeltaPct });
    const buyerGrowthBefore = compare(previous.metrics.uniqueBuyers, prior[1].metrics.uniqueBuyers, now).percent;
    const earlierGrowth = compare(prior[1].metrics.uniqueBuyers, prior[2].metrics.uniqueBuyers, now).percent;
    const buyerAcceleration = compare(buyerGrowthBefore, earlierGrowth, now).delta;
    if (Number(buyerAcceleration.value) > 0 && Number(buyerGrowthBefore.value) > 0 && previous.metrics.priceDeltaPct.value != null && Number(previous.metrics.priceDeltaPct.value) <= 0 && Number(current.metrics.priceDeltaPct.value) > 0) {
      addWhy("buyer_growth_precedes_price", { buyerGrowthBefore, buyerAcceleration, earlierPriceDeltaPct: previous.metrics.priceDeltaPct, priceDeltaPct: current.metrics.priceDeltaPct });
    }
  }
  const poolTime = pool.observedAt;
  const poolFact: HistoryFact = { id: `${key}:${poolTime}`, timestamp: poolTime, source: "PoolObservation", completeness: pool.metadata.metricsCoverage === "incomplete" ? "partial" : "complete" };
  const poolId = evidence(poolFact, { ...pool });
  const currentMetric = (value: string | number | null, unit: string, timestamp = poolTime, partial = false) => metric(value, unit, now, timestamp, [poolId], partial);
  const day = windows["24h"];
  const recentCount = (field: "buys" | "sells" | "transactions", name: string) => {
    const window = day.current.metrics[field];
    const value = pool.metadata.countWindow === "24h" && pool.metadata.metricsCoverage === "complete" ? pool.metadata[name] : null;
    return window.value != null ? window : currentMetric(typeof value === "number" ? value : null, "swap_events", typeof pool.metadata.metricsAsOf === "string" ? pool.metadata.metricsAsOf : poolTime);
  };
  const current: MarketIntelligence["current"] = {
    priceUsd: currentMetric(quoteSide ? null : pool.priceUsd, "USD", pool.lastActivityAt ?? poolTime),
    priceQuote: currentMetric(quoteSide ? null : pool.price, `quote:${pool.quoteToken}`, pool.lastActivityAt ?? poolTime),
    liquidityUsd: currentMetric(pool.liquidityUsd, "USD"),
    volume24hUsd: currentMetric(pool.volumeUsd, "USD", typeof pool.metadata.metricsAsOf === "string" ? pool.metadata.metricsAsOf : poolTime, poolFact.completeness === "partial"),
    volume24hQuote: currentMetric(typeof pool.metadata.volume24hQuote === "string" ? pool.metadata.volume24hQuote : null, `quote:${pool.quoteToken}`, typeof pool.metadata.metricsAsOf === "string" ? pool.metadata.metricsAsOf : poolTime, poolFact.completeness === "partial"),
    buys: recentCount("buys", quoteSide ? "sellCount" : "buyCount"), sells: recentCount("sells", quoteSide ? "buyCount" : "sellCount"), transactions: recentCount("transactions", "trades24h"), uniqueTraders: day.current.metrics.uniqueTraders,
    marketAgeSeconds: currentMetric(pool.ageSeconds, "seconds", now.toISOString()),
    holders: holder(now.getTime(), 3_600_000), holderGrowth: day.current.metrics.holderGrowth,
    walletInflow: day.current.metrics.walletInflow, walletOutflow: day.current.metrics.walletOutflow,
    liquidityChange: day.current.metrics.liquidityDeltaPct, priceChange: day.current.metrics.priceDeltaPct, volumeChange: day.vsPrevious.volumeUsd.percent,
  };
  const values = Object.values(current);
  const availability = values.every(m => m.value == null) ? "unavailable" : values.every(m => m.availability === "available") ? "available" : "partial";
  const walletSignals = catalog.walletObservations.filter(row => row.chainId === asset.chainId && row.tokenAddress.toLowerCase() === asset.token.toLowerCase() && Date.parse(row.observedAt) <= now.getTime() && Date.parse(row.observedAt) >= now.getTime() - INTELLIGENCE_WINDOWS["24h"])
    .map(row => ({ ...row, evidenceIds: [evidence({ id: `${row.wallet}:${row.classification}:${row.observedAt}:${row.txHash}:${row.logIndex}`, timestamp: row.observedAt, source: "WalletObservation", completeness: "partial" }, { ...row })] }));
  return { schemaVersion: "1", chainId: pool.chainId, asset: { address: asset.token, symbol: asset.symbol, name: asset.name },
    market: { key, poolId: pool.poolId, poolAddress: pool.poolAddress, venue: pool.venue, baseToken: pool.baseToken, quoteToken: pool.quoteToken, assetSide: quoteSide ? "quote" : "base" },
    generatedAt: now.toISOString(), current, windows, whyNow, walletSignals, provenance: bag.all(), availability,
    confidence: availability === "unavailable" ? "unavailable" : availability === "partial" ? "low" : "high", freshness: current.priceUsd.freshness,
    limitations: [...history.limitations, "Transactions count swap events, not distinct transaction hashes.", "Wallet flows are gross raw-token transfers across this pool boundary; V4 shared-manager flows are unavailable.", "Rolling baseline is the mean of four disjoint prior windows; anomaly score is a descriptive volume z-score.", ...(quoteSide ? ["Base-token USD prices cannot price the quote asset."] : [])] };
}
