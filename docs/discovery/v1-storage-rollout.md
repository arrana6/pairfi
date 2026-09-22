# Discovery V1 storage: design, capacity and proposed rollout

Code-only implementation. **No hosted cleanup, migration, deployment or worker restart was performed.**
The approved target is `robinhood-discovery-preview`, branch `br-noisy-haze-b34aosjw`,
endpoint `ep-royal-hall-b3rprtb9-pooler.c-4.ap-southeast-1.aws.neon.tech/neondb`.
Never substitute another environment. Measurements below are the existing read-only
2026-09-22 16:01–16:02 UTC measurements; this implementation did not query hosted Neon.

## Capacity conclusion

**512 MiB cannot be relied upon for the complete catalog plus useful V1 live data.**
Retention bounds derived history, not the permanent market/asset catalog. The storage
guard reduces functionality before the hard limit; it does not manufacture capacity.
Plan for **at least 2 GiB** and reassess after catalog completion. Higher discovery rates
or more active markets may require more. Keep historical/reconciliation workers paused
until capacity and a separate rollout are approved.

| Measured relation | Rows | Total MiB (heap/TOAST + indexes) | Index MiB |
| --- | ---: | ---: | ---: |
| DiscoveredMarket | 166,467 | 282.23 | 163.87 |
| DiscoveredAsset | 123,255 | 70.20 | 36.80 |
| DiscoveredSwap | 59,497 | 52.96 | 24.50 |
| DiscoveredCandle | 58,693 | 36.91 | 18.58 |
| LiquiditySnapshot | 49,863 | 33.19 | 21.59 |

Catalog: **352.42 MiB**, 2,219.9 allocated bytes per market including its share of assets;
0.7404 assets per market. This is an observed allocated footprint, including churn/free
space, not a measurement of tuple payload alone. Five-table indexes consume 265.33 MiB.
`neondb` alone is 489.06 MiB. Other databases + shared relations bring the branch to
**511.84 / 512 MiB**, about **0.156 MiB** remaining. Using only `pg_database_size(neondb)`
understates the capacity problem.

V4 has 121,684 markets; V2 44,783. Paused history is only at V4 12,059,069 and V2
44,513,181 against target 67,921,375. Counts also contain later live discoveries, so
multiplying counts by block completion percentage would be misleading.

Scenario estimate using observed *historical creation-log rates*, assuming one market
per creation log, the present asset/market ratio and current allocated bytes/market
less the measured redundant asset index:

| V4 rate assumption | V4 markets / million blocks | Projected total markets | Projected catalog MiB |
| --- | ---: | ---: | ---: |
| Older sparse window: 845 logs / 1.125M blocks | 751 | 225,800 | 464 |
| Middle window: 4,341 / 1.125M | 3,859 | 399,395 | 821 |
| Later window: 7,501 / 1.125M | 6,668 | 556,306 | 1,143 |

V2 assumption in each scenario: 835 / 1.125M = 742 per million over the remaining
23.41M blocks; V4 remaining 55.86M. These are scenarios, not exact forecasts: later
live/history overlap reduces some additions, future creation rates/asset reuse and
index bloat can move either direction. Even the sparse case leaves insufficient
room for useful derived data and branch overhead. The middle/later scenarios imply
roughly **0.8–1.12 GiB catalog**, plus **150–300 MiB** bounded live history planning
allowance, ~37 MiB existing non-catalog/branch overhead, and **25–30% free headroom**:
roughly **1.3–1.9 GiB total provisioned capacity**, hence **2 GiB minimum planning size**.
Re-measure per-interval active-market rates before choosing larger budgets.

Raw swaps alone at the measured recent rate of ~10,788/hour and ~933 allocated
bytes/swap would cost ~230 MiB for 24h. They cannot be the rolling-metric store.
The previous growth combined unlimited raw swaps, seven candle intervals, historical
liquidity snapshots, new catalog rows and index/update churn. The catalog is already
the largest component; deleting derived history cannot solve indefinite catalog growth.

## Retention and coverage contract

| Setting | Default | Meaning |
| --- | --- | --- |
| `DISCOVERY_RAW_SWAP_RETENTION_HOURS` | 2 | Recent trades; 0 disables insertion, maximum 24 |
| `DISCOVERY_CANDLE_5M_HOURS` | 48 | Recent 5m candles |
| `DISCOVERY_CANDLE_1H_HOURS` | 168 | Seven days of 1h candles |
| `DISCOVERY_CANDLE_1D_HOURS` | 720 | Thirty days of 1d candles |
| metric bucket retention | 26h | Fixed 24h window + 2h overlap/maintenance allowance |
| liquidity snapshots | none | Current liquidity remains on DiscoveredMarket |
| `DISCOVERY_RETENTION_BATCH` | 500 | Maximum deleted rows per derived table per maintenance transaction |
| `DISCOVERY_RETENTION_INTERVAL_SECONDS` | 30 | Per-process cadence; database advisory lock prevents concurrent pruning |
| `DISCOVERY_RETENTION_ENABLED` | 1 | Set 0 only for deliberate maintenance; disabling removes automatic cleanup |
| `DISCOVERY_STORAGE_SOFT_LIMIT_MB` | 400 | MiB of branch databases + shared relations |
| `DISCOVERY_STORAGE_RESERVE_MB` | 32 | Critical threshold = soft + 32, default 432 MiB |
| `DISCOVERY_STORAGE_FULL_BACKOFF_SECONDS` | 300 | Capacity retry backoff, clamped to at least 60s |

The public discovery chart now offers 5m, 1h, 1d; native PairFi charts are unchanged.
Rows are only written for observed trades, never synthetic gaps. Historical/manual
replays cannot add candles or rolling metrics; only the ordered live stream can.
Old unsupported intervals expire incrementally. Unknown token decimals suppress new
chart candles rather than invent token units. Retention is a time bound with bounded
maintenance lag, not an exact byte quota or a promise to keep up with arbitrary traffic.
At defaults each table can prune at most 60,000 rows/hour per active maintainer; tune
against observed expiration rates after increasing capacity. Busy/locked rows defer.

`volume24h`, trades, buys and sells read 5-minute metric buckets, not raw swaps. The
window is exactly 24h ending at the latest **closed five-minute boundary**, exposed
as `metricsAsOf`; the UI labels this delay. Known zero is 0, incomplete is null and
`metricsCoverage: incomplete`. USD is available only for the canonical supported
USD quote with known decimals. Unknown quotes are not assigned a fabricated USD value.
24h price change remains unavailable when no retained 24h price anchor exists; it is
not reconstructed from a two-hour raw sample.

Coverage requires a contiguous complete live venue cursor spanning the window and a
market observed live by its start. New/historically discovered markets conservatively
warm up individually. Catch-up mode, skipped unknown/malformed logs, cursor gaps,
critical pressure or stale indexing invalidate coverage. No backfill from the existing
partial raw history claims a full day. Read endpoints remain SELECT-only, with no
automatic on-demand ingestion. Rankings are global and use these same metrics;
incomplete discovery markets sort after complete data in Trending and have null volume.

The live stream delays processing by configured confirmations (not a guarantee against
arbitrarily deep reorgs). A transaction advisory lock plus block watermark makes retries
and overlapping windows idempotent after raw pruning. Metric buckets, optional raw/candle
writes, metric cursor and live checkpoint commit together. Failed required catalog/current
state writes prevent this transaction; any failure within it rolls back the checkpoint.
Catalog/current-state writes precede it and can be safely retried; no cleanup alters
historical checkpoints. Do not run concurrent live writers for the same venue or rewind a
live checkpoint alone: deliberate reorg/rewind requires a separate derived-state rebuild.

## Pressure behavior

- Below 400 MiB: required catalog/current state, rolling metrics, bounded raw trades and candles.
- 400–432 MiB: retain required catalog/current state and rolling metrics; stop raw/candle insertion.
- At/above 432 MiB, unknown capacity, or 53100: required catalog/current state and cursors only;
  metrics become explicitly incomplete. No historical snapshots in any mode.
- 53100 escapes the short DB retry loop immediately, triggers one bounded maintenance attempt,
  holds critical mode for the backoff period and pauses worker retries for 300s by default.
  Required persistence failures never advance the live checkpoint. Reconcile aborts on 53100.

Retention uses short transactions, a nonblocking advisory lock, `SKIP LOCKED`, 200ms
lock timeout and 1.5s statement timeout. A busy retention pass cannot hold live writes
indefinitely. PostgreSQL DELETE usually frees reusable pages without shrinking allocated
files. The guard deliberately does not count dead rows as physically returned capacity;
it may remain in pressure mode until maintenance/increased capacity. No VACUUM FULL,
REINDEX, TRUNCATE or catalog deletion occurs automatically. At an already-full branch,
retention itself may fail for lack of working space; this is why a one-time maintenance
window is necessary. Guards cannot guarantee continued catalog writes at hard capacity.

## Index audit

| Table / index | Action and justification |
| --- | --- |
| Market `(chainId, venueId)` | Drop; left prefix of preserved unique `(chainId, venueId, poolId)` |
| Asset `(normalizedAddress)` | Drop; V1 address lookup always includes chain, covered by preserved unique `(chainId, normalizedAddress)` |
| Candle `(marketId, interval, openTime DESC)` | Drop; primary key has same leading keys, supports reverse time scan |
| Snapshot `(marketId, timestamp)` | Drop; no public V1 historical-liquidity reader; snapshots are no longer written |
| Market PK, marketKey unique, chain/venue/pool unique | Keep all identity/dedup constraints even where stored strings overlap |
| Market createdAt, createdBlock, lastSwapAt, liquidityUsd, tradeCount by chain | Keep list/sort/indexer paths |
| Market baseAssetId, quoteAssetId, poolId, poolAddress, classification | Keep relationships/search/detail paths |
| Asset PK, chain/address unique, symbol, name | Keep identity and search |
| Swap PK, txHash/logIndex unique, market/timestamp, global timestamp | Keep dedup, recent trades, price anchor and retention |
| Snapshot PK and market/block/source unique | Keep identity; empty table is cheap |
| Candle primary key | Keep identity/time-series reads |

Added: global candle `openTime` index for bounded expiry; metric bucket PK
`(marketId, openTime)` plus global `openTime` expiry index; metric cursor PK.
Never infer an index is safe to drop solely from `idx_scan=0` since stats can reset.

Measured removable asset index: **10.406 MiB**; duplicate candle index: **9.227 MiB**;
**19.633 MiB measured gross savings**, plus two smaller indexes not individually captured
in the top-15 measurement. Each omitted index was below ~8.63 MiB, so a conservative
current gross range is **~20–37 MiB**. New small time indexes/metric storage offset this;
actual net savings must be measured during the approved rollout. Truncating candle and
snapshot tables already reclaims their indexes: do not count those savings twice.

## Exact proposed one-time hosted cleanup — NOT EXECUTED

This plan is reviewable, **not authorization to execute**. Do not run it until a separate
approval covers temporary live pause, maintenance, rollout and restoration. An increased
capacity decision is also required before claiming launch readiness or resuming catalog.

1. Verify the exact Preview endpoint/branch above and current branch storage. Record all
   `DiscoveryIndexerState` rows and exact market/asset/venue/native counts externally.
   Historical checkpoints must remain V4 12,059,069 (resume 12,059,070) and V2 44,513,181
   (resume 44,513,182), unless a newly verified record establishes a later checkpoint.
   Identify the actual stored shard IDs from the rows; do not guess or rewrite them.
2. Keep historical/reconciliation workers stopped. With separate approval, gracefully
   pause live writers, wait for in-flight commits, and record checkpoints again. Existing
   old-code writers would recreate unbounded history during/after cleanup, so do not
   run cleanup while leaving them active. Arrange an external backup/recovery point for
   retained data and any derived history the operator needs before irreversible commit.
3. Run the following short transaction against **only** this Preview. `RESTRICT` is
   deliberate: an unexpected FK causes failure, never a cascading deletion. If any
   statement fails, roll back and diagnose; do not substitute catalog deletion.

   ```sql
   BEGIN;
   SET LOCAL lock_timeout = '5s';
   SET LOCAL statement_timeout = '30s';
   TRUNCATE TABLE "DiscoveredSwap", "DiscoveredCandle", "LiquiditySnapshot" RESTRICT;
   COMMIT;
   ```

   This deliberately resets only replaceable trade/chart/liquidity history; a huge DELETE
   would not promptly return files at the hard limit. No RESTART IDENTITY or CASCADE.
   No DiscoveredMarket, DiscoveredAsset, MarketVenue, DiscoveryIndexerState or PairFi-native
   row is changed. Existing checkpoints remain authoritative; do not rewind for backfill.
4. While writers remain paused, run **only the reviewed pending migration**
   `20260922170000_discovery_storage` using the normal approved Prisma deployment workflow.
   Inspect `prisma migrate status` first; stop if unrelated migrations are pending. The SQL
   drops the four indexes above, adds nullable coverage, creates empty rolling tables and
   a candle expiry index. It does not synthesize metrics or move checkpoints. Do not apply
   SQL ad hoc and leave Prisma migration history inconsistent.
5. Re-measure total branch bytes, compare the retained counts/checkpoints to the recorded
   values exactly, confirm dedup constraints and new schema. Optional ANALYZE may refresh
   planner estimates, but no VACUUM FULL/REINDEX is needed or included in this plan.
6. Only after explicit rollout approval, set `PAIRFI_DISCOVERY_STORAGE_ROLLOUT_APPROVED=true`
   for the intended hosted build and roll out the tested code. The new hosted build guard
   otherwise exits **before DB access**, preventing branch push from auto-migrating Neon.
   Do not enable fixture-unseed or any unrelated maintenance flags.
7. Resume only the approved updated live worker at the preserved checkpoints. Catch-up
   preserves catalog/current state without claiming complete metrics. Raw trades refill
   in normal mode, charts fill going forward, and metrics stay incomplete until at least
   24h of continuous fully covered normal/pressure-mode live data has accumulated. There
   is no automatic reconciliation restart, historical restart or 24h raw rehydration.
8. Verify both venue checkpoints advance, error rates, actual growth/expiry throughput,
   raw TTL, candle TTLs and metric coverage. Historical workers need separate authorization
   and sufficient capacity before resuming exactly from their recorded checkpoints.

### Expected immediate size after cleanup

511.844 − 52.961 raw − 36.906 candles − 33.188 snapshots = **388.789 MiB**.
Dropping the asset index saves another 10.406 MiB => **378.383 MiB**, then the unmeasured
market chain/venue index saves up to ~8.63 MiB. Empty relation/new-index overhead is small.
Expect **~370–379 MiB branch total immediately after cleanup**, before refill/schema
coverage updates. The **325–350 MiB target is not supported** by safe removals alone.
Reaching that would require separately evaluated catalog compaction/schema redesign,
not deleting catalog rows or pretending that a DELETE returned allocated disk space.
The catalog's current 352.42 MiB plus branch overhead is the binding constraint.

## Validation

`pnpm validate:launch-round1` starts fresh loopback-only PostgreSQL clusters with a
whitelisted environment, applies checked-in SQL locally, and stops only its own cluster.
It checks stable filtered pagination (including 150k extra markets), global Volume and
Trending, read-only details with zero RPC calls, nullable/zero metrics after raw deletion,
rolling-window/overlap idempotence, actual PostgreSQL 53100 injection, transaction rollback,
pressure modes, bounded retention and exact catalog/checkpoint preservation.

Additional checks: `pnpm typecheck --incremental false`, `pnpm lint`, and a clean-environment
`pnpm exec next build --webpack` with an unreachable loopback DB URL. The normal build
script is not used for validation. Hosted migrations and hosted credentials are excluded.
