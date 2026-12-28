# Alchemy credit runway v1

Analysis date: 2026-12-25.

The provider-independence ledger recorded that Alchemy startup credits would not be received. This note prices hypothetical `$5,000` and `$10,000` credit scenarios. It does not claim that credits were approved, offered, or granted.

PAYG basis: `$0.50` per million CU for the first 300M, then `$0.45`. FAQ flat `$0.525` is a sensitivity. Prices come from public pages retrieved 2026-12-23.

## What credits actually buy

Credit runway is a dollar and CU question. CU/s only changes how fast a fixed CU bill is consumed.

| Job | CU | PAYG USD |
| --- | ---: | ---: |
| Live catch-up, Free 10-block rules | 859,427,280 | $401.74 |
| Live catch-up, assumed 2,000-block | 36,489,160 | $18.24 |
| Stay-live, current 10-block writer | 2,144,142,000 / month | $979.86 / month |
| Stay-live, FAQ flat | same CU | $1,125.67 / month |
| Stay-live, provider cap 2,000, near-head batch still 200 | 1,280,763,000 / month | $591.34 / month |

Free 30M CU/month is ignored in the PAYG credit math below unless noted. If Free CU continues alongside credits, monthly burn falls by at most `$15` at `$0.50`/M. That does not change the runway conclusion.

## Runway if credits fund current 10-block stay-live only

| Credits | Stay-live months | 6-month support | 12-month support |
| ---: | ---: | --- | --- |
| $5,000 | 5.10 | Does not cover. Unrounded PAYG $979.8639 × 6 = $5,879.18 | Does not cover. Unrounded PAYG $979.8639 × 12 = $11,758.37 |
| $10,000 | 10.21 | Covers stay-live only, with about $4,121 remaining before catch-up and history | Does not cover. Shortfall about $1,758 before catch-up and history |

`$5,000 / 6 = $833.33` per month, below `$979.86`.
`$10,000 / 6 = $1,666.67` per month, above `$979.86`.
`$10,000 / 12 = $833.33` per month, below `$979.86`.

## Runway after adding dated live catch-up

| Credits | Stay-live + 10-block catch-up | Stay-live + 2,000-block catch-up |
| ---: | --- | --- |
| $5,000 | 5.10 months of stay-live already exhausts credits; catch-up does not fit | Catch-up $18.24 still leaves stay-live at 5.08 months |
| $10,000 | About 9.80 stay-live months after $401.74 catch-up | About 10.19 stay-live months after $18.24 catch-up |

If month 1 also pays dated catch-up, tiered PAYG is `$996.28` with assumed 2,000-block catch-up and `$1,366.61` with Free 10-block catch-up. After that month, `$5,000` lasts about `5.09` or `4.71` stay-live months; `$10,000` lasts about `10.19` or `9.81`. FAQ `$0.525`/M stay-live runway is `4.44` months for `$5,000` and `8.88` months for `$10,000`.

At 1,000 CU/s, month-1 CU for stay-live plus Free 10-block catch-up is `3,003,569,280`, above the `2,592,000,000` CU monthly ceiling of a saturated 1,000 CU/s pacer. Catch-up while staying live then needs leftover CU/s: `1,000 - 827.22 = 172.78`. Historical catalog, V2 replay, V4 retention repair, liquidity, and candles are extra and mostly unmeasured. They shorten runway further.

## Throughput scenarios

| Sustained CU/s | 10-block catch-up duration | 2,000-block catch-up duration | Stay-live headroom vs 827.22 CU/s | Monthly CU if saturated 30 days |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 795.77 h | 33.79 h | −527.22 | 777,600,000 |
| 1,000 | 238.73 h | 10.14 h | +172.78 | 2,592,000,000 |
| 2,000 | 119.36 h | 5.07 h | +1,172.78 | 5,184,000,000 |
| 10,000 temporary backfill | 23.87 h | 1.01 h | +9,172.78 | 25,920,000,000 |

1,000 CU/s is the minimum discussed stay-live rate with modest headroom. 2,000 CU/s is preferred. Temporary 10,000 CU/s is a backfill burst, not a monthly credit strategy: saturating 10,000 CU/s would consume far more CU than stay-live requires.

## Log-range and archive effects on runway

If paid range is later probed and the writer batch remains capped at 2,000, dated catch-up falls from `$401.74` to `$18.24`. Stay-live remains the runway driver. Archive from 8928/9070 does not by itself reduce CU; it makes historical jobs possible.

## Conditions for Alchemy to become primary infrastructure

Alchemy can become the primary provider only if all of the following are later true:

1. Account monthly CU is far above 30M, either by PAYG or by granted credits with a known expiry.
2. Sustained CU/s is at least 1,000, preferably 2,000, and the writer pacer is later approved to use that capability.
3. `eth_getLogs` range on chain 4663 is at least 200 to 2,000 blocks.
4. Archive headers, logs, and receipts exist from blocks 8928 and 9070.
5. `eth_getBlockReceipts` works on 4663.
6. A dedicated discovery app is isolated from trading traffic.
7. A bounded PAYG capability probe succeeds. Verbal confirmation is not enough.
8. Writer-limit changes remain a separate approval. Hostname defaults still fail closed to Free limits unless explicit capability settings are present.

Until those conditions hold, Alchemy remains a verification RPC with Free defaults, not a complete primary infrastructure.
