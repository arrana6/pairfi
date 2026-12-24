# Alchemy meeting brief for Discovery ingestion

Discussion only. This brief does not authorize a plan change, a live probe, a writer-limit change, or a writer start.

Chain: Robinhood Mainnet 4663.
Verification URL class: dedicated `DISCOVERY_RPC_URL`. Public Robinhood RPC stays refused.
Finalized head used for sizing: `144795056`. Confirmed head: `144795048`.
Writer CU table, not the public `eth_blockNumber` 10 CU listing, is the local estimate basis.
Production coverage facts below come from the independently validated read-only inventory in `docs/discovery/discovery-production-cursor-inventory-144795056-v1.md`. This brief did not re-read production, re-run the probe, or call RPC.

Provider-independent architecture in the companion design docs stays as reviewed. This brief does not rewrite those decisions.

## What Discovery needs from Alchemy

Discovery needs a verification and polling transport that can:

1. Stay on chain 4663 with archive headers, logs, and receipts back through V2 factory start 8928 and V4 PoolManager start 9070. Pre-`121266000` coverage is unproven in this database, so archive depth through venue start remains a meeting requirement.
2. Serve `eth_getLogs` with a range and CU/s that can close the live V2/V4 pool-discovery gap to confirmed head `144795048`, then stay at the tip.
3. Serve historical catalog, V2 Swap/Sync replay, V4 trade repair, liquidity reads, and candle rebuild as separate coverage jobs. Live pool-discovery catch-up does not complete those jobs.
4. Serve `eth_getBlockByNumber`, `eth_getBlockReceipts`, `eth_getTransactionByHash`, and `eth_call` for canonical checks, V2 reserves, V4 StateView, and ERC-20 metadata.
5. Fail in a way the writer can detect: range errors, 429, cap-sized pages, and incomplete payloads.

The current writer still forces 10-block `eth_getLogs` and 300 CU/s on any `alchemy.com` URL. A plan upgrade without a later capability-config change will not change that runtime.

A live lastBlock is a resume cursor. It is not a completeness certificate for trades, liquidity, candles, V3, or history before `121266000`. Missing history stays missing.

## Independently validated production coverage

Writer remains unstarted. Live V2 and V4 cursors were unchanged after the inventory read.

| Item | Validated value | What it proves |
| --- | --- | --- |
| V2 live cursor | last `122046236` / safe `122046228` / start `121266000` / hash `0x07fb8de2766ed8c2c8156cb85a5ed11b7db96f3b6cb55ae88b8d2ab16887153d` | Live pool-discovery resume `122046229`. |
| V4 live cursor | last `121787235` / safe `121787227` / start `121266000` / hash `0xac0ce0a6d5e9aac8b58425f16353acce8aa26b9b1c18834c42fb933c94af944a` | Live PoolManager resume `121787228`. |
| `chain-head` lastBlock | `122049283` | Stored November 24 cursor. Finalized head used for sizing remains `144795056`. |
| Absent cursors | history, `catalog-target`, `uniswap-v2-events`, V3 | Historical catalog, V2 event replay, and V3 have no recorded resume. |
| Catalog | 498 V2 pairs, 0 V3, 1586 V4 pools, 2084 markets, 1889 assets | Current `pairfi_discovery` catalog. The old 44,783 V2 pair figure is a 2026-09-22 measurement, not the current catalog. |
| V2 swaps | 2785 rows, `121332316`–`122046200` | Short retained live trade window. |
| V4 swaps | 29588 rows, `121401404`–`121514685` | Retained raw swaps stop at `121514685`. |
| V4 later coverage | 87904 later swaps recorded after `121514685` | Those later trades are recorded in coverage windows and are absent from the raw swap table. |
| Empty stores | `HistoricalV2Event`, `HistoricalV2MetricBucket`, `LiquiditySnapshot`, `DiscoveryHistoryGap` | Empty gap-table contents do not prove complete history. |
| Coverage unions | V2 `121388499`–`122046236`; V4 `121315378`–`121787235` | One successful island per live venue. |
| Uncovered prefixes from startBlock `121266000` | V2 122499 blocks; V4 49378 blocks | Coverage rows are absent for those prefixes. |
| Failed windows after live lastBlocks | V2 statement timeout; V4 connect timeout; both 2026-11-24 | Failed windows sit after the live lastBlock and do not extend successful coverage. |
| Liquidity | V2 reserves and USD null; V4 raw liquidity present, `liquidityUsd` null; snapshots empty | Raw V4 liquidity is stored pool state. USD liquidity is unverified. |
| Candles and metrics | Candles only 2026-11-23/24; V2 241 metric buckets; V4 none | Candle history is a two-day retained window. |
| Near-head topic scan | Current V2 pair count 498 still exceeds the 40-pair threshold | Near-head still uses topic-bounded Swap/Sync, then drops unknown pairs. |

Coverage rows begin on 2026-11-23. Factory start 8928 and PoolManager start 9070 through `121265999` remain unproven in this database. No retained market has `createdBlock` before live `startBlock` `121266000`.

## Catch-up scenarios for discussion

These six jobs are separate. Completing one job does not complete the others. Worst-case figures from `docs/discovery/discovery-catchup-recalculation-144795056-v1.md` stay worst-case labels, not a rebuild plan.

### 1. Live V2/V4 pool-discovery catch-up

Resume from current V2 `122046229` and V4 `121787228` to confirmed head `144795048`. Combined Free 10-block live catch-up remains **859,427,280 CU** (859.43M CU). At 300 CU/s that is 795.77 hours and about 28.6 times the 30M Free monthly allowance.

After this job, pool-discovery cursors can advance. V2 catch-up still reads factory `PairCreated` only. V4 catch-up still reads `Initialize` and `Swap` and skips `ModifyLiquidity`. This job does not prove V2 Swap/Sync history, V4 verified liquidity, V3 coverage, or trading eligibility.

### 2. Historical catalog backfill

History and `catalog-target` cursors are absent. Current catalog begins at V2 `createdBlock` `121266059` and V4 `121266628`.

Two backfill starts remain open, depending on whether pre-`121266000` coverage is required:

| Required start | Span to discuss | Current evidence |
| --- | --- | --- |
| Factory / PoolManager start | V2 8928 and V4 9070 through the live start, then onward as needed | Unproven in this database. Archive from 8928 and 9070 is still required for this choice. |
| Live `startBlock` `121266000` | Fill from `121266000`, including uncovered prefixes V2 122499 blocks and V4 49378 blocks | Current catalog and `CanonicalBlock` samples begin at this startBlock. Prefixes still have no coverage rows. |

Catalog backfill scans `PairCreated` / `Initialize` only. It does not move live cursors. Worst-case full-span catalog CU from venue start remains a worst-case label.

### 3. V2 trade/event replay

`HistoricalV2Event` is empty. `uniswap-v2-events` is absent. 231 V2 coverage windows are not gap-free. Live catch-up would still skip Swap/Sync while `behind > 10_000`. Remaining V2 trade work is unmeasured remaining-job size. Worst-case address-filtered replay figures in the catch-up note stay worst-case labels.

### 4. V4 trade retention gap after `121514685`

Retained V4 swaps stop at `121514685`. Coverage windows after that block through `121787235` recorded 87904 later swaps that are not retained as raw rows. All 274 V4 coverage windows are not gap-free. A later live catch-up that persists swaps from the current resume would still leave the retention gap after `121514685` until an explicit repair reads those windows.

### 5. Liquidity and candle rebuild

`LiquiditySnapshot` is empty. All 498 V2 markets have null reserves and null `liquidityUsd`. All 1586 V4 markets have raw `liquidity` and `sqrtPriceX96`, with `liquidityUsd` null. Candles exist only for 2026-11-23/24. V2 has 241 metric buckets. V4 has none. V4 metric cursor `since` is null. Rebuild needs targeted `eth_call` for V2 `getReserves` and V4 StateView, plus retained or replayed trade history. Raw logs and raw V4 liquidity are not verified USD liquidity.

### 6. V3 remains off

V3 has no cursor, no markets, live polling off, and an unproven start block. No V3 catch-up estimate is issued. V3 stays off until the start block is proven and a later live-ingest gate is separately approved.

## Usage figures for discussion

Probe totals below are previously accepted operator/review facts from prior PASS reviews. They were not re-verified in this documentation pass. Live catch-up CU is the reviewed Free 10-block model, reconciled against the independently validated live cursors.

| Item | Value | Basis |
| --- | --- | --- |
| Bounded live probe | 59 requests / ~2,235 CU | Previously accepted operator/review fact from a prior PASS review. Not re-verified in this pass. |
| Independent review | 30 requests / 1,065 CU | Previously accepted operator/review fact from a prior PASS review. Not re-verified in this pass. |
| Probe windows | empty tip window; 3 Swap + 3 Sync matching SQL; empty checkpoint window | Previously accepted operator/review facts. Not re-verified in this pass. |
| Stay-live getLogs | 350.625 CU/s | Offline model |
| Full stay-live | 827.22 CU/s, 2,144,142,000 CU/month | Offline model |
| Live catch-up at Free 10-block rules | 859,427,280 CU | Offline recalculation at finalized head 144795056, confirmed head 144795048. Live V2/V4 lastBlocks and hashes independently validated. |
| Assumed 2,000-block catch-up | 36,489,160 CU | Offline recalculation. Paid range not probed. `36,489,160 > 30,000,000`, so this row still needs paid monthly CU. |
| Every-block hybrid header verify | 336,600,000 CU/month at 20 CU | Offline. Before receipts or samples. |
| Historical catalog, V2 trade replay, V4 retention repair, liquidity, candles | Unmeasured remaining-job size | History, event, and snapshot stores are empty or absent. Worst-case labels in the catch-up note are not remaining-job measurements. |

Free 300 CU/s cannot stay live. Free 30M CU/month cannot finish the current live catch-up. The assumed paid 2,000-block catch-up of 36,489,160 CU also exceeds the 30M Free monthly cap. Historical jobs sit on top of that live catch-up bill and are not included in 859,427,280 CU.

Current V2 pair count 498 still exceeds the 40-pair near-head topic-scan threshold. Live catch-up CU is driven by 10-block `getLogs` pages. Pair count affects near-head address versus topic scan, not the Free live catch-up total.

## Coverage requirements Alchemy must be able to serve

Minimum discussion targets, not a purchase request. These are coverage jobs, not a claim that any job is already complete.

| Need | Requirement | Why |
| --- | --- | --- |
| Stay-live CU/s | At least 1,000 CU/s sustained; 2,000 CU/s preferred | Full stay-live model is 827.22 CU/s. Headroom covers retries and reconcile. |
| Catch-up CU/s | 2,000+ CU/s if the 10-block cap remains; 10,000 CU/s if large windows are used | 859M CU at 300 CU/s is 796 hours. 36.5M CU at 10,000 CU/s is about 1 hour. |
| Monthly CU, RPC-only stay-live | About 2.15B CU, plus live catch-up, plus any approved historical jobs | Measured stay-live model. PAYG public price about $980 to $1,126 depending on the published rate card. Historical jobs are extra. |
| Monthly CU, hybrid verification | Sampled budget to be agreed. Every-block headers alone are 336.6M CU. | Sample rate is not chosen. |
| `eth_getLogs` range | At least 200 to 2,000 blocks on 4663, with documented 10,000-log and 150 MB caps | Writer near-head batch is 200. Catch-up max is 2,000. History windows start at 500,000 and still split to the provider cap. |
| Archive | Headers, logs, and receipts from block 8928 | Canonical hash checks, historical catalog, and repair. Pre-`121266000` coverage is unproven in this database. |
| Receipts | `eth_getBlockReceipts` on 4663 | Single-block `getLogsSafe` completeness. |
| Burst | Rolling-window behavior under 3x reconcile | Writer issues primary plus two half-range reads. |
| Historical catalog logs | Factory `PairCreated` and PoolManager `Initialize` from the chosen start through the live catalog | History and `catalog-target` cursors are absent. |
| V2 trade replay | Address- or topic-bounded Swap/Sync from the missing event start through the live cursor and across the catch-up gap | `HistoricalV2Event` empty. Events cursor absent. |
| V4 trade repair | PoolManager `Swap` for windows after `121514685` whose raw rows are not retained | 87904 later swaps recorded in coverage and absent from `DiscoveredSwap`. |
| Liquidity reads | V2 `getReserves` and V4 StateView `eth_call` across the catalog | Snapshots empty. V2 reserves null. V4 `liquidityUsd` null. |
| Candle rebuild inputs | Headers, timestamps, and retained or replayed swaps for the missing candle span | Candles only 2026-11-23/24. |
| V3 | No live V3 traffic until start block is proven | Start block unknown. Live polling off. |

PAYG public pages list 10,000 CU/s and unlimited Robinhood `eth_getLogs` range. Those paid capabilities were not live-probed on this account.

## Remaining uncertainties

These items stay open after the independent inventory review. They are meeting inputs, not completed proofs.

- Factory start 8928 and PoolManager start 9070 through `121265999` are unproven in this database.
- Full `CanonicalBlock` parent-link walk of 219026 rows was skipped. Stored headers are a sparse sample.
- V3 start block is unknown.
- Topic-scan completeness on a busy all-pairs window is unproven. Current 498 V2 pairs still exceed the 40-pair threshold.
- Independent completeness of successful coverage windows against a second source is unproven.
- Empty `DiscoveryHistoryGap` does not prove complete history.
- Prefixes from `121266000` have no coverage rows: V2 122499 blocks, V4 49378 blocks.
- Whether pre-`121266000` catalog coverage is required is a product decision still open for the historical backfill start.

## Technical questions

1. On this account, what `eth_getLogs` block range, response-size cap, and 10,000-log behavior apply to Robinhood Mainnet 4663 today?
2. What sustained and burst CU/s does the account have, and is throughput measured per app over the documented rolling window?
3. Are archive headers, logs, and receipts available from blocks 8928 and 9070 through the current finalized head `144795056`?
4. What are the account CU costs for `eth_getLogs`, `eth_getBlockByNumber`, `eth_blockNumber`, `eth_getBlockReceipts`, `eth_getTransactionByHash`, and `eth_call`?
5. Does topic-only `eth_getLogs` without an address filter return complete Swap/Sync pages on 4663 for the current 498-pair catalog, including busy windows above 6 logs?
6. When a 10-block Free limit is removed, does the same key still return the Free-range error, or only the paid range?
7. How does Alchemy surface 429, CU exhaustion, and monthly caps? Is retry-after present?
8. Can a dedicated Discovery app be isolated from trading traffic, with its own key rotation and usage cap?
9. Are websocket new-head or log subscriptions available on 4663, and are they billed separately from CU?
10. What is the recommended independent completeness check if the same provider serves both the primary `eth_getLogs` and the reconcile halves?
11. Does `eth_getBlockReceipts` return the same log identity fields the writer already matches: address, topics, data, log index, transaction hash, block hash?
12. What happens to in-flight requests during key rotation?
13. Is there a committed monthly CU or CU/s quote for 2.15B CU stay-live, for the 859.43M CU live catch-up, and for a hybrid verification budget well below stay-live?
14. Can Alchemy confirm that empty `eth_getLogs` pages for a 10-block 4663 window are complete, not truncated?
15. Are there chain-specific restrictions on large `eth_call` batches for V2 `getReserves` and V4 StateView?
16. Can archive `eth_getLogs` serve factory `PairCreated` from 8928 and PoolManager `Initialize` from 9070, including the unproven span through `121265999` and the uncovered prefixes after `121266000`?
17. Can the same archive path replay V2 Swap/Sync for historical catalog pairs while `HistoricalV2Event` is empty and `uniswap-v2-events` is absent?
18. Can PoolManager `Swap` logs be re-read for V4 blocks after `121514685` through the current V4 lastBlock `121787235`, covering the 87904 recorded later swaps that are not retained as raw rows?
19. What independent completeness evidence can Alchemy provide for successful coverage windows, given that this inventory skipped a full parent-link walk and did not compare windows to a second source?
20. After live pool-discovery catch-up, what CU and range budget remains for liquidity `eth_call` rebuild and candle-input replay, given empty snapshots and candles only on 2026-11-23/24?
21. Until a V3 start block is proven, can the account still guarantee archive access from a later proven V3 start without enabling V3 live polling now?

## What not to promise in the meeting

- Do not promise to lift writer limits in the meeting.
- Do not activate a stream or change production flags.
- Do not treat a verbal PAYG confirmation as a substitute for a later bounded capability probe.
- Do not treat live lastBlocks, empty gap-table rows, or a future live catch-up as complete coverage.
- Do not skip missing history, uncovered prefixes, the V2 event gap, or the V4 retention gap after `121514685`.
- Do not enable V3 in the meeting.
- Do not share RPC URLs, API keys, or `.local-awsk-rds-proxy.json`.

## After the meeting

Required later approvals, each separate:

1. Bounded PAYG capability probe on chain 4663.
2. Writer capability-config change, if the probe supports it.
3. Any paid-plan change.
4. Hybrid staging implementation, if still chosen.
5. Any approved historical catalog, V2 event, V4 retention, liquidity, or candle job, each with its own coverage report.
6. V3 start-block proof and live-ingest gate, if V3 is later requested.
7. Writer activation.

## Addendum: credits are optional acceleration

DEXOMO will receive no Alchemy startup credits. This brief remains a discussion list for an optional commercial meeting. Local provider-independent architecture, adapters, routing, and offline validation do not depend on that meeting or on Alchemy credits. Writer limits stay at today's safe defaults until a later capability probe and a separate writer-limit approval.
