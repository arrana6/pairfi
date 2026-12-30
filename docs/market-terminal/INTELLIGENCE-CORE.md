# Terminal intelligence core

Base: `integration/pairfi-v1-final` at `ecdd50b1f506e2c067f4cd364b90000d4e5db84f`.

Terminal and Agents share `createObservationApi().getMarketIntelligence`. The implementation lives under `lib/intel/terminal`; it extends the existing observation read boundary and the DYOR `EvidenceBag` / `EvidenceRecord` contract. It is a read model, not a strategy engine, indexer, new provider hierarchy, or DYOR replacement.

## Consumption

Server callers use `getMarketIntelligence(token, { chainId })` from `lib/agents/observations` (also exported from `lib/intel/terminal`). HTTP callers use:

```
GET /api/intelligence/4663/0x<asset>
GET /api/intelligence/46630/0x<asset>?venue=pairfi-native&poolId=0x<pairId>
```

The read response is `AssetIntelligence` with `schemaVersion: "1"`, chain/address identity, generation time, market results, `marketsTruncated`, availability and source availability. An empty/unavailable catalog remains explicitly unavailable. Market identity includes chain, venue, pool ID, pool address, base/quote addresses and which side the requested asset occupies. A quote asset never inherits the base asset's price. Exact market selection uses both `venue` and `poolId` and the existing exact-market readers, bypassing catalog-page limits.

Reads select at most three markets, preferring base-side markets and then USD liquidity, with deterministic identity ties. Agents select one primary base-side market for historical volume growth. Asset aggregation is not substituted for that market's comparison denominator. More than three markets requires explicit market selection; `marketsTruncated` exposes the cap.

Every metric contains a decimal string or `null`, unit, availability, evidence-quality confidence, freshness, evidence IDs, and an unavailable/partial reason. Quote units include the quote contract address. USD and quote values are separate. Confidence describes supporting evidence, not investment merit. No prose generation or ranking policy is introduced.

`current` includes price, liquidity, 24h volume, 24h directional swap counts, unique traders, age, holders, holder growth, raw-token wallet flows and changes. `windows` contains current, previous and rolling-baseline measurements and comparisons. `walletSignals` reuses stored `WalletObservation` classifications with their original window and evidence; overlapping classifications are never summed into flow totals.

## Window semantics

All event ranges are `[start, end)`. The current window ends at the latest closed five-minute boundary for 5m, 15m and 1h; 6h and 24h end at the latest closed hourly boundary. The response includes both the evaluation time and actual boundaries. Open/forming buckets are excluded. Previous windows are adjacent and equal in duration. The rolling baseline is the arithmetic mean of four disjoint preceding windows, including the previous window and excluding the current window.

| Measurement | Definition |
| --- | --- |
| Price delta | `(last close - first open) / first open * 100`; USD and quote calculations remain separate |
| Volume delta / ratio | Current total minus reference total / current total divided by reference total |
| Volume velocity | Window volume divided by window minutes |
| Volume acceleration | Difference of current and previous USD velocity divided by window minutes |
| Transaction acceleration | Difference of event counts divided by squared window minutes |
| Liquidity delta | Percent difference of bounded boundary snapshots |
| Buy/sell imbalance | `(buys - sells) / (buys + sells) * 100`; no directional events means unavailable |
| Unique traders / buyers | Distinct lowercase observed trader addresses; never sender/router substitution |
| Trader growth | Percent difference between complete, equal-duration unique-trader counts |
| Holder growth | Absolute/percent difference of boundary snapshots, preserving completeness |
| Wallet flow | Gross raw-token transfers from the known pool to wallets / wallets to the pool; excludes mint, burn and self transfers |
| Trend persistence | Absolute mean sign of per-bar log returns, in `[0, 1]` |
| Volatility | Population standard deviation of per-bar `ln(close/open)` returns, times 100; at least three bars |
| Anomaly score | Current USD volume z-score against four prior totals; missing/constant baseline means unavailable |

Snapshot boundaries use the latest sample at or before the boundary, no more than one underlying bucket old. No future sample or interpolation is used. Current holder count permits a one-hour-old sample. USD opens missing from native charts can use existing boundary price snapshots. Absolute amounts use the existing decimal arithmetic helpers; floating-point calculations are confined to descriptive volatility/trend/z-score statistics.

Complete bucket grids and non-null component values are required for totals. Missing buckets are never filled with zero or scaled to a full interval. Returned duplicate candles, swap logs and transfer logs are deduplicated. Overlapping resolutions are not added together. Rolling 24h snapshot volume is never subtracted to manufacture 5m/15m volume. Percentages and ratios with a nonpositive denominator stay unavailable; known zero totals remain zero.

Freshness carries the real sample/window time; a sample older than 15 minutes is labeled stale. This can legitimately describe a closed hourly window: consumers must inspect its boundaries. Historical comparison operands retain their own times; the comparison's freshness follows its newest endpoint. Stored observation reads preserve their original timestamps.

## Existing source reuse and limits

- Discovery 4663 uses the existing discovery read transport for bounded 5m/1h candles and swaps, or existing indexed tables when no remote transport is configured. No discovery worker or API build is changed.
- Remote discovery's `v` is ambiguous (USD when known, otherwise quote volume), so it is never treated as USD. Explicit `volumeQuote` remains available as quote volume. The current remote contract does not certify continuous candle/trader coverage; derived values remain partial. It cannot currently enable a certified volume-growth strategy signal.
- Local discovery reads the existing `DiscoveredCandle`, `DiscoveredSwap` and `LiquiditySnapshot` tables. Its compact-metric watermark does not certify retained candle/swaps completeness. These derived totals also remain partial unless a future existing-source adapter provides a real coverage certificate. Current certified 24h discovery counts remain usable independently.
- Native 46630 uses the existing authenticated `nativeGet` transport and `/chart` / `/trades` endpoints. The chart contract supplies `PriceSnapshot` USD close, bucket volume and liquidity; the existing history flag controls completeness. Missing USD opens stay missing; quote OHLC is not relabeled USD. Legacy zero-liquidity defaults are treated as unavailable.
- `PoolObservation` history supplies point samples; `AssetObservation` supplies optional holder samples. Both are read from the existing Agents database and labeled partial when underlying index freshness/completeness cannot be certified. No new snapshot writer or scheduler is added.
- `HolderSnapshot`, `TokenTransfer`, and `WalletObservation` reuse the observation catalog. Holder growth depends on actual samples. Bounded transfer samples produce partial flows, never a complete holder census or whale identity. No known pool address means no pool-attributed wallet flow (including V4 shared-manager pools).
- Current asset sums now remain null if any participating pool value is missing. Neither missing markets nor missing source values become zero.

Limits per market: 61 five-minute candles, 121 hourly candles, 50 remote discovery swaps / 1,000 local swaps / 500 native trades, and 1,000 existing pool/asset observation samples over 121 hours. The candle limits cover the longest required window plus four baseline windows and a boundary bucket. Source failures are isolated and recorded in `limitations`. There is no history backfill, RPC log scan, external paid-provider call, or persistence on a read. The provider evaluates four candidates concurrently and deduplicates market-history reads within the run.

## Why-Now and Agent integration

Why-Now evidence contains typed conditions and numerical operands, each linked to DYOR-compatible provenance. Supported conditions are equal-window volume comparison, positive USD price change with falling liquidity, and buyer growth accelerating in an earlier disjoint window before positive price change. Temporal lead evidence is not a causal claim. Only available operands produce these condition records; partial metrics remain inspectable in the windows.

The existing `robinhood-observation-provider`, `ChainObservation`, strategies, score/threshold logic, `AgentDefinition`, `AgentRun`, `AgentSignal` and `AgentSuggestion` remain intact. Certified primary-market 24h volume growth fills the existing nullable field. Partial growth stays null. The corresponding existing `AgentSignal.evidence` retains the measurement and its supporting provenance. No strategy thresholds are loosened. Token-specific transfer/holder enrichment is cached separately from the shared candidate catalog so candidate discovery cannot mask token detail reads.

## Database and operations

No Prisma schema or migration changes. Existing V1 migrations and data are unchanged. No database writes, Oracle changes, Production deployment, or blockchain transactions are part of this work. Manual Oracle DB work required for this change: **none**. Deploying this application code and any future change to source coverage are separate operational decisions.

Validation results and command logs are under `evidence/terminal-intelligence`. Tests use fixtures/mocked transports; build commands use an unreachable loopback database URL and no remote service credentials. `pnpm build` (which invokes hosted migrations) is not used.
