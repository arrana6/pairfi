# Historical backfill duration and cost v1

Sizing snapshot: finalized head `144795056`, confirmed head `144795048`, inventory 2026-12-23.
These are not 2026-12-25 live heads.

## Live V2/V4 pool-discovery catch-up

Accepted Free 10-block model: `859,427,280` CU. Assumed 2,000-block model: `36,489,160` CU.

| Scenario | CU | CU/s | Duration | Monthly CU fit | PAYG USD |
| --- | ---: | ---: | ---: | --- | ---: |
| Free 10-block, 300 CU/s | 859,427,280 | 300 | 795.77 h | No | n/a on Free; $401.74 if billed PAYG |
| Free 10-block, 1,000 CU/s | 859,427,280 | 1,000 | 238.73 h | Needs paid monthly CU | $401.74 |
| Free 10-block, 2,000 CU/s | 859,427,280 | 2,000 | 119.36 h | Needs paid monthly CU | $401.74 |
| Free 10-block, 10,000 CU/s | 859,427,280 | 10,000 | 23.87 h | Needs paid monthly CU | $401.74 |
| Assumed 2,000-block, 300 CU/s | 36,489,160 | 300 | 33.79 h | No, `36,489,160 > 30,000,000` | $18.24 |
| Assumed 2,000-block, 1,000 CU/s | 36,489,160 | 1,000 | 10.14 h | Needs paid monthly CU | $18.24 |
| Assumed 2,000-block, 2,000 CU/s | 36,489,160 | 2,000 | 5.07 h | Needs paid monthly CU | $18.24 |
| Assumed 2,000-block, 10,000 CU/s | 36,489,160 | 10,000 | 1.01 h | Needs paid monthly CU | $18.24 |

CU/s changes duration. It does not change the CU bill of a fixed job. Temporary higher backfill throughput is useful only after monthly CU, range, and archive are sufficient.

PAYG uses $0.50/M for the first 300M CU, then $0.45/M. Catch-up jobs above 300M CU therefore mix both tiers.

## Log-range reconstruction

Writer outer catch-up batch still caps at 2,000, so caps above 2,000 do not reduce this job further.

| getLogs cap | Reconstructed CU | Fits 30M? | Hours at 1,000 CU/s | Label |
| ---: | ---: | --- | ---: | --- |
| 10 | 859,427,400 | No | 238.73 | reconstruction; accepted cited value remains 859,427,280 |
| 100 | 115,041,540 | No | 31.96 | estimate; unprobed |
| 200 | 73,686,900 | No | 20.47 | estimate; unprobed |
| 500 | 48,888,660 | No | 13.58 | estimate; unprobed |
| 1,000 | 40,622,340 | No | 11.28 | estimate; unprobed |
| 2,000 | 36,489,180 | No | 10.14 | reconstruction; accepted cited value remains 36,489,160 |
| 10,000 or unlimited | 36,489,180 | No | 10.14 | estimate; writer batch cap binds |

No reconstructed live catch-up range fits Alchemy Free 30M CU/month.

At the assumed 2,000-block range, catch-up is no longer getLogs-dominated. Of the accepted `36,489,160` CU, getLogs are `4,157,280` CU and headers are `30,428,640` CU. Free 10-block catch-up remains getLogs-dominated.

## Other historical jobs

These jobs sit on top of live catch-up.

| Job | Duration / cost | Label |
| --- | --- | --- |
| Catalog from 8928/9070, Free 10-block | V2 2,606,150,340 CU worst case | not a rebuild plan |
| Catalog from 8928/9070, 500,000-block windows | 52,200 CU per venue worst case | PAYG range unprobed |
| Shared Substreams history from 8928 | 144,786,121 processed blocks | multiplier unverified |
| Graph Free time for that history | 20.68 months at 7M/month, multiplier 1 | estimate |
| Pinax Free time if entire $25 buys blocks | 10.14 months, egress ignored, live unverified | excluded from guarantee |
| V2 trade replay | unmeasured remaining work; worst-case labels only | events cursor absent |
| V4 retention repair after `121514685` | 87,904 unretained recorded swaps | inventory fact; CU unmeasured |
| Liquidity snapshot | 73,400 CU for V2 `getReserves` plus V4 `getSlot0` and `getLiquidity`; 41,680 CU one-call lower bound | estimate |
| Candle rebuild | unmeasured | candles only 2026-11-23/24 |
| V3 | not estimated | start unknown |

## Moving-head effect

At 300 CU/s, Free catch-up takes 795.77 h. Modeled chain growth during that wall clock is about 18.6M blocks. Stay-live getLogs already exceed 300 CU/s, so the backlog cannot close on Free.

A 2-day model-growth sensitivity after the inventory raises 10-block catch-up to `901,584,680` CU. That is not a new accepted snapshot.

## Archive scenarios

| Archive access | Effect |
| --- | --- |
| Headers, logs, receipts from 8928/9070 | Required for complete protocol history and canonical repair |
| Archive only from `121266000` | Can repair the live-start era; pre-`121266000` remains unproven |
| Full node only, no archive | Cannot honestly backfill old history |

Chainstack Developer is documented as full node. Archive starts at Growth $49. That paid archive is not authorized here.
