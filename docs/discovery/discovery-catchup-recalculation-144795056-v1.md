# Discovery catch-up recalculation against finalized head 144795056

Review only. Offline arithmetic from recorded checkpoints, proven start blocks, and current writer coverage rules. No live RPC, no production database read, and no writer start.

Checkpoint: `76d3f2ecfff9d0f40eaa8804cce6a3d925cd4a25` on `feat/discovery-consolidation`.
Finalized head for this task: `144795056`. The obsolete `122049283` / `122.05M` head is not used.
Confirmations: 8. Confirmed head: `144795048`.
CU figures use the writer table in `lib/discovery/writer-rpc.ts` (`eth_getLogs` 60, `eth_getBlockByNumber` 20, `eth_blockNumber` 20). Public Alchemy docs list `eth_blockNumber` at 10 CU; this recalculation stays on the writer table.

## Coverage facts versus unknown coverage

This design-review pass did not re-read production, re-probe hashes, or call RPC. Cursor last-blocks, proven start blocks, and writer rules below are source-backed. V2/V4 checkpoint hashes and probe-window hashes are previously accepted operator/review facts from prior PASS reviews. They were not re-verified in this pass. Pair count 44,783 remains not re-read.

| Item | Value | What it proves |
| --- | --- | --- |
| Chain | 4663 | Writer refuses any other chain. |
| Finalized head | 144795056 | Observed finalized head for this task. Confirmed head is `144795048` (`144795056 - 8`). |
| V2 live cursor | lastBlock `122046236`, hash `0x07fb8de2766ed8c2c8156cb85a5ed11b7db96f3b6cb55ae88b8d2ab16887153d` | Live pool-discovery resume. Hash is a previously accepted operator/review fact, not re-verified in this pass. Not trade coverage. |
| V4 live cursor | lastBlock `121787235`, hash `0xac0ce0a6d5e9aac8b58425f16353acce8aa26b9b1c18834c42fb933c94af944a` | Live PoolManager resume. Hash is a previously accepted operator/review fact, not re-verified in this pass. Not verified liquidity. |
| V2 resume | `122046229` (`safeBlock + 1`) | Next live V2 window start. |
| V4 resume | `121787228` (`safeBlock + 1`) | Next live V4 window start. |
| V2 factory start | block 8928 | Proven deployment. |
| V4 PoolManager start | block 9070 | Proven deployment. |
| Probe windows | empty `144795047-144795056`; Swap+Sync match at `122032280-122032289`; empty `122046167-122046176`; block `122046172` hash `0x4b5af92753b99b2f272a790f96853b87e2976dce1a3b0ff50eb8cc30b8252875` | Previously accepted operator/review facts from prior PASS reviews. Not re-verified in this pass. Bounded same-provider samples. Not full-span completeness. |
| V2 pair count used in models | 44,783 | 2026-09-22 catalog measurement. Current count was not re-read. |

Unknown, and not invented here:

| Item | Why unknown |
| --- | --- |
| `uniswap-v2-history` / `uniswap-v4-history` current lastBlock | Not in the accepted checkpoint set. Older Neon preview notes are not current `pairfi_discovery` evidence. |
| `catalog-target` | Same. |
| `uniswap-v2-events` lastBlock | Trade coverage cursor. December 22 apply created `HistoricalV2Event`; the event cursor value was not in the accepted facts. |
| V3 start block, checkpoint, and history | Start block is null. Live poller is false. |
| Full parent-linked `CanonicalBlock` coverage of every historical block | Catch-up stores a tail sample. A tail-linked span is not parent-linked history. |
| Current V2 pair count | Not re-measured. |
| Topic-scan completeness on a busy all-pairs window | Still same-provider trust. Largest previously accepted probed topic page was 6 logs; that probe was not re-verified in this pass. 10k-cap unobserved. |
| Whether every block from venue start through the live cursor was scanned | Live lastBlock is a resume cursor, not a completeness certificate for trades, liquidity, or V3. |

A live catch-up that reaches `144795048` would advance pool-discovery cursors. It would not, by itself, prove V2 Swap/Sync history, V4 verified liquidity, V3 coverage, or trading eligibility.

## Live spans at confirmed head 144795048

| Venue | Resume | Confirmed head | Inclusive span | Behind at start (`confirmed - resume`) | Catch-up? |
| --- | ---: | ---: | ---: | ---: | --- |
| V2 | 122046229 | 144795048 | 22,748,820 | 22,748,819 | Yes, `behind > 10_000` |
| V4 | 121787228 | 144795048 | 23,007,821 | 23,007,820 | Yes, `behind > 10_000` |
| V3 | none | 144795048 | unknown | unknown | Live polling off. No span. |

Near-head begins when `behind <= 10_000`, so `from >= 144785048`. The last 10,001 confirmed blocks are the near-head band. Catch-up classification uses window `from`, not window `to`. A 2,000-block catch-up window can therefore cross into that band while still using catch-up rules.

Simulated writer overlap is 8 blocks: after a window ending at `to`, the next resume is `to - 7`. Catch-up batch starts at 800 and grows by half after sparse success, capped at 2,000. Near-head batch is 200. On Alchemy Free, `getLogsSafe` still splits every window into 10-block pages, each reconciled 3x.

## Writer rules applied

V2 catch-up (`behind > 10_000`): factory `PairCreated` only. Swap/Sync are not read. `liveWindowIndexesEvents(true)` is false. Metrics stay incomplete.

V2 near-head: factory `PairCreated` plus known-pair Swap/Sync. With a provider block cap and more than 40 pairs, one topic-bounded Swap/Sync read, then drop unknown pairs. Topic scan remains unprobed.

V4 catch-up: PoolManager `Initialize` and `Swap`. `ModifyLiquidity` and trader `from` lookups are skipped. Unknown-pool swaps keep the window incomplete. Catch-up timestamps interpolate window endpoints.

V4 near-head: `Initialize`, `Swap`, and `ModifyLiquidity`, plus `eth_getTransactionByHash` for trader identity. `ModifyLiquidity` is not persisted as verified liquidity.

V3: `applyV3Logs` exists. Live poller false. `DISCOVERY_VENUES=uniswap-v3` is rejected. No catch-up estimate is issued.

History backfill (`*-history`) is a separate command. It scans `PairCreated` / `Initialize` only, uses adaptive windows, and does not move live cursors. This recalculation does not assume those history cursors.

## V2 live catch-up to 144795048

Normal model: Free 10-block cap, growing catch-up batch, 8-block overlap, topic scan near head, 44,783 pairs.

| Segment | Windows | GetLogs | Notes |
| --- | ---: | ---: | --- |
| Catch-up `PairCreated` only | 11,417 | 6,849,540 | About 22.83M scanned block-slots including overlap. Catch-up timestamp reads are 2 per window. |
| Near-head `PairCreated` + Swap/Sync | 44 | 5,220 | Last 8,700 scanned slots. Near-head timestamp reads assume 1 per scanned slot; live log density was not measured. |
| Venue total | 11,461 | 6,854,760 | Plus 756,426 header reads, 31,534 timestamp reads, 11,461 head reads. Timestamp total is 22,834 source-backed catch-up endpoint reads plus 8,700 assumed near-head reads. |
| Venue CU | | | **427,274,020** |

Coverage after this live catch-up:

- Pool discovery can advance to the confirmed head.
- V2 Swap/Sync for the catch-up span remain unindexed by the live path.
- Simulated transition: last catch-up window `144784701-144786700` skips Swap/Sync; next near-head starts at `144786693`. Blocks `144784701-144786692` (1,992 blocks) are not re-read as trades by that handoff. Trade coverage still depends on `uniswap-v2-events` or a later near-head replay that actually starts at the gap.
- `PairCreated` is not trade coverage. Tail-linked canonical headers are not Swap/Sync coverage.

If the `uniswap-v2-events` cursor is unknown, remaining V2 trade work is unknown. Worst-case address-filtered replay of the live gap, 1,120 pair chunks, 200-block event batches, 3x reconcile:

| Assumption | GetLogs | CU | Label |
| --- | ---: | ---: | --- |
| Free 10-block, live gap 22,748,820, events cursor absent | 7,643,603,520 | 458,616,211,200 | Unknown coverage, worst case. Not established remaining work. |
| Assumed 200-block `eth_getLogs`, same gap | 382,183,200 | 22,930,992,000 | Assumed paid range. Still worst case. |
| Free 10-block, from factory start 8928 | 48,648,139,680 | 2,918,888,380,800 | Unknown full trade history. Recalculated as `ceil(144,786,121 / 10) × 1,120 × 3` getLogs, then `× 60` CU. Do not treat as required if existing events are preserved. |

## V4 live catch-up to 144795048

Normal model: same Free cap, growth, and overlap.

| Segment | Windows | GetLogs | Notes |
| --- | ---: | ---: | --- |
| Catch-up `Initialize` + `Swap` | 11,547 | included | Skips `ModifyLiquidity` and trader `from`. Catch-up timestamp reads are 2 per window. |
| Near-head three events | 44 | included | Adds `ModifyLiquidity`. About 8,741 tx lookups assume 1 `eth_getTransactionByHash` per simulated near-head scanned slot; live V4 swap density was not measured. Near-head timestamp reads likewise assume 1 per scanned slot. |
| Venue total | 11,591 | 6,930,163 | Plus 765,006 header reads, 31,835 timestamp reads, 11,591 head reads, 1 single-block receipt read. Timestamp total is 23,094 source-backed catch-up endpoint reads plus 8,741 assumed near-head reads. The 8,741 trader lookups remain assumed. |
| Venue CU | | | **432,153,260** |

Coverage after this live catch-up:

- Pool discovery and swaps can advance. Unknown-pool swaps still mark the window incomplete.
- `ModifyLiquidity` during catch-up is unread except for the 8-block overlap when near-head resumes.
- Absolute liquidity still needs StateView. Raw Swap logs are not verified liquidity.
- Catch-up may persist swaps through `applyLiveWindow` when storage mode allows, while metrics stay incomplete.

## V3

| Item | Finding |
| --- | --- |
| Start block | Unproven. Registry value is null. |
| Checkpoint | None recorded. |
| Live polling | Off. |
| Catch-up span, windows, requests, CU, time | **Unknown. Not estimated.** |
| Decoder | `PoolCreated` from documented factory `0x1f7d7550B1b028f7571E69A784071F0205FD2EfA`; `Swap` / `Mint` / `Burn` only for pools already in the store. |
| Liquidity | Mint/burn amounts are position deltas, not reserves and not USD liquidity. |

A later V3 estimate needs a proven start block, a recorded cursor or an explicit genesis scan approval, and a live-ingest gate. This review does not enable V3.

## Combined live catch-up CU and time

Normal Free model, V2+V4, overlap, growing batch:

| Limit set | Combined CU | Time | Fits 30M CU / month? | Moving-head growth during that time |
| --- | ---: | ---: | --- | --- |
| Current writer on `alchemy.com`: 10-block + 300 CU/s | 859,427,280 | 795.77 h | No. About 28.6x the monthly Free allowance. | About 18,601,031 blocks. Stay-live getLogs already 350.625 CU/s, so the backlog cannot close. |
| Same 10-block math, if a 10,000 CU/s pacer existed | 859,427,280 | 23.87 h | CU still exceeds Free monthly allowance. | About 558,000 blocks. Pacer change is not implemented. |
| Assumed paid 2,000-block `eth_getLogs`, current 300 CU/s pacer still on | 36,489,160 | 33.79 h | No. `36,489,160 > 30,000,000`. Needs paid monthly CU. Time is pacer-bound. | About 789,754 blocks. Range override exists today. Pacer override does not. |
| Assumed paid 2,000-block range and 10,000 CU/s | 36,489,160 | 1.01 h | Needs paid monthly CU. | About 23,693 blocks. PAYG range and CU/s were not live-probed. |

Fixed 800-block catch-up windows raise Free CU to 912,569,360 because header reads increase. Fixed 2,000-block windows without overlap are 855,573,100. Without overlap, only the first window still contains the previous checkpoint hash and reads 66 headers; later no-overlap windows whose span exceeds 64 read 65 headers (`from` plus the 64-block tail), not 66. GetLogs dominate the Free bill.

The previous frozen-head snapshot of 5,280,820 CU used head `122049283` and a V2 span of 3,047, which was inside the near-head band and therefore included Swap/Sync. That snapshot is obsolete for this head.

## History catalog scan, remaining coverage unknown

Catalog backfill is `PairCreated` / `Initialize` only. Full span from proven start through confirmed head:

| Venue | Full inclusive span |
| --- | ---: |
| V2 8928 → 144795048 | 144,786,121 |
| V4 9070 → 144795048 | 144,785,979 |

Worst-case catalog getLogs if history cursors were absent:

| Cap | V2 pages | V2 getLogs | V2 CU | Label |
| --- | ---: | ---: | ---: | --- |
| Free 10-block | 14,478,613 | 43,435,839 | 2,606,150,340 | Worst case. History cursor unknown. GetLogs = `14,478,613 × 3`. CU = `43,435,839 × 60`. No extra 20 CU is included. |
| Assumed 500,000-block history window | 290 | 870 | 52,200 | Worst case. PAYG unlimited range is documented, not probed. Writer still splits to the configured cap. |

These worst-case catalog figures are not a plan to rebuild the catalog. Existing markets and live cursors stay. Unknown history cursors must be read later under a separate approval before anyone claims remaining catalog work.

## Stay-live after catch-up

These rates do not depend on the obsolete 122.05M head.

| Model | CU/s | Daily CU | Monthly CU | Fits Free 300 CU/s? |
| --- | ---: | ---: | ---: | --- |
| GetLogs only, 10-block, 3 query kinds, 3x reconcile | 350.625 | 30,294,000 | 908,820,000 | No |
| Full stay-live writer model | 827.22 | 71,471,400 | 2,144,142,000 | No |
| Assumed 200-block paid windows, same 3 kinds and 3x reconcile | 494.12 | 42,692,100 | 1,280,763,000 | Needs paid CU/s. Still above 300. |

Stay-live still cannot run on Alchemy Free. A paid range change without a CU/s change still cannot stay live on the current 300 CU/s pacer.

## Recalculation controls

- No live RPC.
- No production database read.
- V2/V4 last-blocks and resumes are previously accepted checkpoint facts. Checkpoint hashes and probe-window hashes are previously accepted operator/review facts from prior PASS reviews. They were not re-verified in this design-review pass.
- Pair count 44,783 is a recorded measurement, not a fresh catalog count. It remains not re-read.
- Catch-up timestamp reads of 2 per window are source-backed. Near-head timestamp reads and V4 trader-lookup counts assume unmeasured live log density.
- V3 cost is omitted because coverage is unknown.
- Worst-case history and event figures are labeled unknown.
- Confirmed head remains `144795048` = finalized `144795056` minus 8. Combined Free live catch-up remains 859,427,280 CU and 795.77 h.
