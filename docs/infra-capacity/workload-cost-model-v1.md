# Workload and cost model v1

Analysis date: 2026-12-25. Inventory date: 2026-12-23. Baseline: `6ae758d`.
No live RPC. No production database read.

Evidence classes: **confirmed measurement**, **documented commercial term**, **estimate**, **assumption**, **unknown**.

Accepted CU uses the writer table: `eth_getLogs` 60, `eth_getBlockByNumber` 20, `eth_blockNumber` 20, `eth_getBlockReceipts` 20, `eth_call` 20, `eth_getTransactionByHash` 20.

## 1. Existing historical backlog

Immediate. Live pool-discovery catch-up from V2 resume `122046229` and V4 resume `121787228` to confirmed head `144795048`.

| Item | Value | Class |
| --- | --- | --- |
| V2 span | 22,748,820 blocks | confirmed from dated cursors |
| V4 span | 23,007,821 blocks | confirmed from dated cursors |
| Free 10-block combined CU | 859,427,280 | estimate, accepted recalculation |
| Hours at 300 CU/s | 795.77 | estimate |
| Assumed 2,000-block CU | 36,489,160 | estimate; paid range unprobed |
| Fits Alchemy Free 30M CU/month | No. 28.65× the monthly allowance | estimate |

This job advances pool-discovery cursors. It does not complete V2 Swap/Sync history, V4 verified liquidity, V3, or trading eligibility.

Independent reconstruction in `analysis/infra-capacity/model.py` matches V2 exactly at `427,274,020` CU and reconstructs combined CU at `859,427,400` (`+120` CU). A second independent writer simulation reproduced the accepted V4 getLogs `6,930,163` and combined `859,427,280` exactly. The accepted `859,427,280` remains the cited snapshot. The `+120` CU delta is a one-block-page receipt accounting difference, not a new remaining-job measurement.

Pair count does not drive this Free catch-up bill. The bill is 10-block `getLogs` pages. Current catalog is 498 V2 pairs, not 44,783.

## 2. Complete protocol history from verified deployment starts

V2 factory start `8928` and V4 PoolManager start `9070` are proven. Coverage from those starts through `121265999` is unproven in `pairfi_discovery`. V3 start is unknown; V3 cost is not estimated.

| Item | Value | Class |
| --- | --- | --- |
| Span 8928 → 144795048 | 144,786,121 blocks | confirmed arithmetic |
| Shared Substreams pass, one processed-block count | 144,786,121 processed blocks | assumption that one shared module bills once per block; multiplier unverified |
| Graph Free months at 7M blocks, multiplier 1 | 20.68 months | estimate |
| Catalog worst-case V2 Free 10-block | 2,606,150,340 CU | worst-case label; history cursors absent; not a rebuild plan |
| Catalog worst-case V2 500,000-block windows | 52,200 CU | worst-case label; PAYG range unprobed |

History and `catalog-target` cursors are absent. Current catalog begins at V2 `121266059` and V4 `121266628`.

## 3. Continuous near-head indexing

Independent of the obsolete `122049283` head. Uses `561,000` blocks/day and `16,830,000` blocks/month.

| Model | CU/s | CU/month | Class |
| --- | ---: | ---: | --- |
| GetLogs only, 10-block, 3 kinds, 3× reconcile | 350.625 | 908,820,000 | estimate |
| Full stay-live writer | 827.22 | 2,144,142,000 | estimate |
| Full stay-live, assumed 200-block getLogs, overhead unchanged | 494.12 | 1,280,763,000 | estimate; accepted assumed figure |
| Full stay-live, provider cap 2,000, near-head batch still 200 | 494.12 | 1,280,763,000 | estimate; writer near-head batch binds |
| Every-block header verify | 129.86 | 336,600,000 | estimate; before receipts |

Alchemy Free 300 CU/s cannot stay live. The 494.12 CU/s figure reconciles as stay-live overhead `476.595` plus 200-block getLogs-only `17.53125`.

Stay-live overhead is dominated by modeled per-block timestamp and V4 trader lookups. Those near-head densities were not live-measured. The cited month `2,144,142,000` CU comes from daily `71,471,400`, not from multiplying the rounded `827.22` CU/s by `86,400 × 30`.

## 4. Canonical block/header verification

Immediate integrity requirement. Do not sample away reorg safety.

Inventory stored a sparse `CanonicalBlock` sample: 219,026 rows. Full parent-link walk was skipped. Every-block `eth_getBlockByNumber` at 20 CU is `336,600,000` CU/month. Selective historical verification can reduce archive reads for already-proven islands. It cannot skip checkpoint hash checks or reorg rewind.

## 5. Uniswap V2/V3/V4 market discovery and event ingestion

| Venue | Catalog | Live cursor | Notes |
| --- | ---: | --- | --- |
| V2 | 498 | last `122046236` | Catch-up reads `PairCreated` only |
| V3 | 0 | none | Live polling off; start unknown; cost not estimated |
| V4 | 1,586 | last `121787235` | Catch-up reads `Initialize` and `Swap`; skips `ModifyLiquidity` |

Near-head still exceeds the 40-pair topic-scan threshold. Topic-scan completeness is unproven.

## 6. Historical replay and recovery gaps

| Gap | Evidence | Remaining-job size |
| --- | --- | --- |
| `uniswap-v2-events` absent; `HistoricalV2Event` empty | inventory | unmeasured |
| V2 uncovered prefix from `121266000` | 122,499 blocks | coverage rows absent |
| V4 uncovered prefix from `121266000` | 49,378 blocks | coverage rows absent |
| V4 raw swaps stop at `121514685`; 87,904 later swaps recorded, not retained | inventory | repair required. Free getLogs-only re-read of `121514686`–`121787235` is about `4,905,900` CU; bounded estimate, not a completed plan |
| Failed windows after live lastBlocks | 2026-11-24 timeouts | gaps after last success |

Worst-case V2 address-filtered replay of the live gap at 44,783 pairs remains `458,616,211,200` CU on Free 10-block rules. That is a worst-case label, not remaining work. Current 498-pair address-chunk worst case is `5,323,223,880` CU if counted from 10-block pages, or `5,323,266,000` CU if counted from 200-block event windows. Both remain worst-case labels, not remaining-job measurements.

## 7. Liquidity, prices, candles, market metrics

`LiquiditySnapshot` is empty. All 498 V2 markets have null reserves and null `liquidityUsd`. All 1,586 V4 markets have raw liquidity and null `liquidityUsd`. Candles exist only for 2026-11-23/24. One V2 `getReserves` plus V4 `getSlot0` and `getLiquidity` pass is `73,400` CU at 20 CU each. A one-call-per-market lower bound is `41,680` CU. Historical rebuild is unmeasured. Raw logs are not verified USD liquidity.

## 8. Contract-address identification

Read-path methods: `eth_chainId`, `eth_blockNumber`, `eth_getCode`, `eth_call`. The catch-up helper assumes 200 lookups/day at 105 CU = `630,000` CU/month. That lookup rate is an assumption, not a measured production rate. Identification must not share trading send quota.

## 9. User-facing research, Graph, Passport, portfolio

Ordinary reads should come from canonical PostgreSQL. Freshness currently depends on an unstarted writer. Live user traffic is unmeasured. Incomplete coverage must fail closed rather than present stale completeness.

## 10. Isolated trading, autopilot, and agent RPC

Planned product workload. Discovery writer reads `DISCOVERY_RPC_URL` only and ignores trading RPC names and public Robinhood RPC. Uniswap API is optional trading infrastructure at 6 RPS, separate from discovery. Production trading is not claimed. Quota domains stay isolated.

## Immediate versus planned

Immediate: backlog catch-up, history gaps, stay-live once activation is approved, canonical verification, V2/V4 discovery, replay gaps, liquidity/candle rebuild.

Planned: V3 after start-block proof, user-facing freshness at product scale, trading/autopilot/agent RPC, contract-identification volume.

## Sensitivities

| Sensitivity | Result | Label |
| --- | --- | --- |
| +1,122,000 modeled blocks after inventory | 10-block catch-up `901,584,680` CU; 2,000-block `38,286,320` CU | model growth, not observed head |
| Log range 10 / 100 / 200 / 500 / 1,000 / 2,000 | reconstructed CU `859.43M` / `115.04M` / `73.69M` / `48.89M` / `40.62M` / `36.49M` | estimate; paid ranges unprobed |
| Range above 2,000 | no further catch-up CU reduction | writer catch-up batch caps at 2,000 |
| Archive from 8928/9070 | required for complete protocol history | capability requirement |
| Archive only from `121266000` | smaller history job; pre-start coverage remains unproven | product decision still open |

## Unknowns that block a complete cost

- 2026-12-25 live chain head
- V3 start block and cost
- Remaining V2 trade-replay size
- Topic-scan completeness
- Substreams processing multipliers and egress bytes
- Paid Alchemy range, CU/s, and archive on this account
- Live capabilities of dRPC, Validation Cloud, Pinax, Chainstack, QuickNode, Goldsky
- Graph Scaling price
- Production user, trading, and agent request rates
