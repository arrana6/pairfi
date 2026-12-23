# Discovery production cursor inventory against finalized head 144795056

Read-only production inventory. No database write, checkpoint reset, migration, runtime-config change, writer start, live RPC probe, push, or deploy.

Inspected: 2026-12-23. Host SSH `ubuntu@13.235.216.0`. Database `pairfi_discovery`, PostgreSQL 16.16, local socket. Every SQL statement ran inside `BEGIN TRANSACTION READ ONLY` with `statement_timeout` 15s or 30s, then `ROLLBACK`. Consolidation source used only to learn table and cursor names: `91afde4a90f17117b0a6b0d33924c5a27effd2af`. Search worktree `c215881f93b30f25c8984fcbf6cd8278c6b1d85e` was not modified. `.local-awsk-rds-proxy.json` was not opened.

Accepted chain facts, not re-probed: finalized head `144795056`; confirmed head `144795048`. Catch-up arithmetic remains the reviewed Free 10-block model in `docs/discovery/discovery-catchup-recalculation-144795056-v1.md`.

## Independent review confirmation

A later independent review re-validated the production cursor inventory without a writer start, live RPC, or database write. The facts below match this note. This documentation pass did not re-query production.

| Independently validated fact | Result |
| --- | --- |
| Live V2 cursor | last `122046236` / safe `122046228` / start `121266000` / hash `0x07fb8de2766ed8c2c8156cb85a5ed11b7db96f3b6cb55ae88b8d2ab16887153d`. Unchanged. |
| Live V4 cursor | last `121787235` / safe `121787227` / start `121266000` / hash `0xac0ce0a6d5e9aac8b58425f16353acce8aa26b9b1c18834c42fb933c94af944a`. Unchanged. |
| `chain-head` lastBlock | Stored `122049283` is a November 24 cursor. Finalized head remains `144795056`. |
| Absent cursors | history, `catalog-target`, `uniswap-v2-events`, and V3 remain absent. |
| Catalog | 498 V2 pairs, 0 V3, 1586 V4 pools, 2084 markets, 1889 assets. The old 44,783 pair figure is not the current catalog. |
| Retained swaps | V2 2785 rows `121332316`–`122046200`. V4 29588 rows `121401404`–`121514685`. V4 coverage after `121514685` recorded 87904 later swaps that are not retained as raw rows. |
| Empty stores | `HistoricalV2Event`, `HistoricalV2MetricBucket`, `LiquiditySnapshot`, and `DiscoveryHistoryGap` are empty. |
| Coverage unions | V2 `121388499`–`122046236`. V4 `121315378`–`121787235`. Prefixes from startBlock `121266000` have no coverage rows: V2 122499 blocks, V4 49378 blocks. |
| Failed windows | After live lastBlocks: V2 statement timeout, V4 connect timeout, both 2026-11-24. |
| Liquidity | V2 reserves and USD null. V4 raw liquidity present, `liquidityUsd` null. Snapshots empty. |
| Candles and metrics | Candles only 2026-11-23/24. V2 241 metric buckets. V4 none. |
| Live catch-up model | Still 859,427,280 CU against finalized head `144795056` / confirmed `144795048`. |
| Near-head topic scan | Current V2 pair count 498 still exceeds the 40-pair threshold. |
| Writer | Unstarted. |

Catch-up jobs that this inventory does not complete, and that the Alchemy meeting brief now distinguishes:

1. Live V2/V4 pool-discovery catch-up from current resumes to confirmed head `144795048`: still 859.43M CU on Free 10-block rules.
2. Historical catalog backfill from factory/PoolManager start or from `121266000`, depending on whether pre-`121266000` coverage is required.
3. V2 trade/event replay: `HistoricalV2Event` empty, events cursor absent.
4. V4 trade retention gap after `121514685`.
5. Liquidity and candle rebuild: snapshots empty, candles only Nov 23-24.
6. V3 remains off until start block is proven.

A live lastBlock remains a resume cursor. This inventory does not claim complete coverage. Missing history stays missing.

## Writer unstarted

Point-in-time observation after the inventory queries:

| Check | Result |
| --- | --- |
| Discovery writer process | Absent. The only matching Node process is the Discovery API `server.mjs`. |
| `pairfi-discovery-writer.service` | Unit not found. |
| `discovery_writer` sessions on `pairfi_discovery` | 0 |
| Advisory locks | 0 |
| `discovery_writer_fence` | chain 4663, role `discovery-4663`, epoch 0, `owner_pid` 0, claimed_at `2026-12-16 04:32:31.49366+00` |
| Live cursors after inventory | Unchanged from the first read |

The Discovery API, Cloudflare tunnels, and related systemd units were running. Those are read-path processes. They are not the writer.

## Verified cursor inventory

`DiscoveryIndexerState` has three rows. No history, catalog-target, event, shard, or V3 row exists.

| id | venueId | lastBlock | safeBlock | startBlock | lastBlockHash | lastParentHash | updatedAt |
| --- | --- | ---: | ---: | ---: | --- | --- | --- |
| `4663:chain-head` | `chain-head` | 122049283 | 122049291 | 121396296 | empty | empty | 2026-11-24 07:18:44.527 |
| `4663:uniswap-v2` | `uniswap-v2` | 122046236 | 122046228 | 121266000 | `0x07fb8de2766ed8c2c8156cb85a5ed11b7db96f3b6cb55ae88b8d2ab16887153d` | `0x59d69b9bf073dd4da734917991d33bef77603a93bc8c02500337908ac2db5bb0` | 2026-11-24 07:16:41.624 |
| `4663:uniswap-v4` | `uniswap-v4` | 121787235 | 121787227 | 121266000 | `0xac0ce0a6d5e9aac8b58425f16353acce8aa26b9b1c18834c42fb933c94af944a` | `0x11e305ddf5038109b8e6bcb38f16fdb857468091e042ed6dbd58a3999281c59b` | 2026-11-24 07:14:27.556 |

Live resume remains `safeBlock + 1`: V2 `122046229`, V4 `121787228`. Those values match the previously accepted live checkpoints. `CanonicalBlock` hashes at the live lastBlocks match the same V2 and V4 hashes.

`DiscoveryMetricCursor`:

| id | lastBlock | since | through | Meaning |
| --- | ---: | --- | --- | --- |
| `4663:uniswap-v2` | 122046236 | 2026-11-24 06:53:47 | 2026-11-24 07:12:47 | Live V2 metric watermark. `since` is set. |
| `4663:uniswap-v4` | 121787235 | null | 2026-11-23 23:21:20 | Live V4 metric watermark. Null `since` means the last window was incomplete. |

Absent cursor ids, established by the full `DiscoveryIndexerState` and `DiscoveryMetricCursor` reads:

- `4663:uniswap-v2-history`, `4663:uniswap-v4-history`, `4663:uniswap-v3-history`
- `4663:uniswap-v2-history-sN`, `4663:uniswap-v4-history-sN`
- `4663:catalog-target`
- `4663:uniswap-v2-events`
- `4663:uniswap-v2-events-metrics`
- `4663:uniswap-v3`

`chain-head` lastBlock `122049283` is a stored November 24 cursor. It is not the accepted finalized head `144795056`.

## Pair and pool counts

Current catalog, exact `COUNT(*)`:

| Venue | Markets | createdBlock min | createdBlock max | Markets with `tradeCount > 0` | Markets with `lastSwapBlock` |
| --- | ---: | ---: | ---: | ---: | ---: |
| uniswap-v2 | 498 | 121266059 | 122045076 | 40 | 68 |
| uniswap-v4 | 1586 | 121266628 | 121787361 | 162 | 632 |
| uniswap-v3 | 0 | — | — | — | — |
| Total | 2084 | | | | |

Assets: 1889. `MarketVenue` rows: `uniswap-v2` and `uniswap-v4`, both enabled. No V3 venue row.

The 2026-09-22 catalog measurement of 44,783 V2 pairs is not the current `pairfi_discovery` count. Current V2 pair count is 498. No retained market has `createdBlock` before live `startBlock` 121266000.

## Coverage spans

`DiscoveryCoverageSpan` has 1,945 rows. `DiscoveryHistoryGap` has 0 rows. Empty gap-table contents do not prove complete history.

Merged overlapping windows form one island per live venue. Failed windows sit after the live lastBlock and do not extend successful coverage.

| Venue | Successful union | Union blocks | Live startBlock prefix with no coverage row | Failed window |
| --- | --- | ---: | --- | --- |
| uniswap-v2 | 121388499–122046236 | 657738 | 121266000–121388498 (122499 blocks) | 122046229–122046428, statement timeout `57014`, checked 2026-11-24 07:17:12 |
| uniswap-v4 | 121315378–121787235 | 471858 | 121266000–121315377 (49378 blocks) | 121787228–121787477, connect timeout, checked 2026-11-24 07:19:23 |

Successful V2 status mix: 332 `processed-empty` gap-free, 1106 `processed-swaps` gap-free, 231 `processed-swaps` not gap-free. Successful V4 status mix: 274 `processed-swaps`, all not gap-free.

Coverage rows begin on 2026-11-23. They do not cover factory start 8928 or PoolManager start 9070 through 121265999.

## Earliest and latest retained events

| Store | V2 | V3 | V4 |
| --- | --- | --- | --- |
| `DiscoveredMarket.createdBlock` | 121266059–122045076 | none | 121266628–121787361 |
| `DiscoveredSwap.blockNumber` | 2785 rows, 121332316–122046200, 2026-11-23 10:15:03–2026-11-24 07:12:43 | none | 29588 rows, 121401404–121514685, 2026-11-23 12:17:54–2026-11-23 15:30:36 |
| `DiscoverySwapReceipt.blockNumber` | 3101 rows, 121266596–122046200 | none | 31675 rows, 121266628–121514685 |
| `HistoricalV2Event` | 0 rows | n/a | n/a |
| `HistoricalV2MetricBucket` | 0 rows | n/a | n/a |
| `DiscoveredCandle` | 5m 711 / 1h 121 / 1d 70; 2026-11-23 08:15 through 2026-11-24 07:10 | none | 5m 3231 / 1h 1018 / 1d 632; 2026-11-23 08:15 through 2026-11-23 23:20 |
| `DiscoveryMetricBucket` | 241 rows, 2026-11-23 08:25–2026-11-24 07:10 | none | 0 rows |
| `LiquiditySnapshot` | 0 rows | 0 | 0 rows |
| `CanonicalBlock` | 160728 rows, 121266000–122046236 | none | 58298 rows, 121266000–121787235 |

Raw `DiscoveredSwap` retention is shorter than receipt retention. V2 has 316 receipts before the first retained swap. V4 has 2087 receipts before the first retained swap. V4 retained swaps and receipts stop at 121514685, while 146 later V4 coverage windows through 121787235 recorded 87904 swaps. Those later V4 trades are not in the current raw swap table.

`CanonicalBlock` stores a sparse header sample, not every block in the live span. V2 live span 121266000–122046236 is 780237 blocks and 160728 stored headers. V4 live span 121266000–121787235 is 521236 blocks and 58298 stored headers. A full parent-link walk of 219026 canonical rows was skipped.

## Pool discovery versus trade, liquidity, and candles

| Coverage kind | V2 | V3 | V4 |
| --- | --- | --- | --- |
| Pool discovery | Live cursor 122046236. Catalog is 498 pairs created from 121266059. History and catalog-target cursors are absent. Factory start 8928 through 121266058 is unproven in this database. | No cursor, no markets, live polling off, start block unproven. | Live cursor 121787235. Catalog is 1586 pools created from 121266628. History and catalog-target cursors are absent. PoolManager start 9070 through 121266627 is unproven in this database. |
| Trades | Live retained swaps 121332316–122046200. `uniswap-v2-events` is absent. `HistoricalV2Event` is empty. 231 coverage windows are not gap-free. Catch-up still would not index historical Swap/Sync. | None | Live retained swaps 121401404–121514685. Coverage claims later processed-swaps through 121787235, but those raw rows are not retained. All 274 V4 coverage windows are not gap-free. |
| Liquidity | `LiquiditySnapshot` empty. All 498 markets have null `liquidity` and null `liquidityUsd`. Historical Sync rows were not stored. | None | All 1586 markets have raw `liquidity` and `sqrtPriceX96`. `liquidityUsd` is null on every market. `LiquiditySnapshot` empty. Raw V4 liquidity is not verified USD liquidity. |
| Candles | Short retained window on 2026-11-23/24 only. | None | Short retained window on 2026-11-23 only. No V4 metric buckets. Metric cursor `since` is null. |

A live lastBlock is a resume cursor. It is not a completeness certificate for trades, liquidity, candles, or V3.

## Previously unknown cursors

| Cursor | Prior status | This inventory |
| --- | --- | --- |
| `uniswap-v2-history` lastBlock | Unknown | Established absent |
| `uniswap-v4-history` lastBlock | Unknown | Established absent |
| `catalog-target` | Unknown | Established absent |
| `uniswap-v2-events` lastBlock | Unknown | Established absent |
| `uniswap-v2-events-metrics` | Not in the accepted set | Established absent |
| History shards | Not listed | Established absent |
| V3 checkpoint and history | Unknown | Established absent |
| Current V2 pair count | Not re-read; 44,783 recorded | Established 498 |
| Current V4 pool count | Not re-read | Established 1586 |

Still unknown after this inventory and the independent review:

- Whether any block from V2 factory start 8928 or V4 PoolManager start 9070 through 121265999 was ever scanned into this database
- Full parent-linked `CanonicalBlock` coverage of every historical block. The parent-link walk was skipped.
- V3 start block
- Topic-scan completeness on a busy all-pairs window
- Independent completeness of every successful coverage window against a second source

## Reconciliation against the 859.43M CU catch-up model

The reviewed live catch-up model still uses the same V2 and V4 lastBlocks and resumes. Production re-read those values and hashes. Confirmed head remains `144795048`. Combined Free live catch-up remains **859,427,280 CU**.

| Model item | Inventory result |
| --- | --- |
| V2 resume 122046229 | Confirmed. `safeBlock` 122046228. |
| V4 resume 121787228 | Confirmed. `safeBlock` 121787227. |
| V2 catch-up PairCreated only | Unchanged writer rule. Live catch-up would still not fill V2 trades. |
| V4 catch-up Initialize+Swap | Unchanged writer rule. `ModifyLiquidity` still skipped in catch-up. |
| V3 live off | Confirmed. No V3 cursor or markets. |
| Pair count 44,783 in the old model | Current V2 count is 498. Live catch-up CU is driven by 10-block `getLogs` pages, not pair count. Near-head still exceeds the 40-pair topic-scan threshold. |
| Remaining V2 trade work | Event cursor is absent and `HistoricalV2Event` is empty. Remaining historical trade work is still not a measured remaining-job size. Worst-case replay figures in the catch-up note stay worst-case labels. |
| History catalog remaining work | History and catalog-target cursors are absent. Current catalog begins at block 121266059 / 121266628, not at proven venue start. Worst-case full-span catalog figures remain worst-case labels, not a rebuild plan. |

A live catch-up that reached `144795048` would advance pool-discovery cursors. It would not prove V2 Swap/Sync history, V4 verified liquidity, V3 coverage, or trading eligibility.

## Query limits

- Timeouts used: 15s for catalog and cursor reads; 30s for counts, joins, and coverage-span merges.
- No query timed out.
- Exact `COUNT(*)` was used on tables whose catalog estimates were small or unanalyzed. `HistoricalV2Event` and `HistoricalV2MetricBucket` estimates were `-1`; exact counts are 0.
- Skipped: unrestricted parent-link scan of 219026 `CanonicalBlock` rows; any live RPC; any write.

## Files

This note records the inventory. The Alchemy meeting brief was later updated from the independently validated facts. Runtime code was not changed. Nothing was committed.
