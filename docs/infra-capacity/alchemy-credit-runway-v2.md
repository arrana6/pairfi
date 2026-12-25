# Alchemy credit runway v2

Analysis date: 2026-12-25. Accepted RPC baseline `e3a3349`. Credits are hypothetical and not granted.

PAYG basis remains `$0.50`/M CU for the first 300M, then `$0.45`/M.

## Stay-live and catch-up prices

| Job | PAYG USD |
| --- | ---: |
| Current 10-block stay-live | `$979.86` / month |
| Optimized 200-block stay-live | `$591.34` / month |
| Hybrid every-block header verification, writer rate | `$166.47` / month |
| Dated 10-block catch-up | `$401.74` |
| Assumed 2,000-block catch-up | `$18.24` |

## Hypothetical runway, stay-live only

| Credits | Current 10-block months | Optimized 200-block months | Hybrid header-verify months |
| ---: | ---: | ---: | ---: |
| `$5,000` | 5.10 | 8.46 | 30.04 |
| `$10,000` | 10.21 | 16.91 | 60.07 |
| `$15,000` | 15.31 | 25.37 | 90.11 |

| Credits | 6-month current | 12-month current | 6-month optimized | 12-month optimized |
| ---: | --- | --- | --- | --- |
| `$5,000` | Does not cover | Does not cover | Covers stay-live only | Does not cover |
| `$10,000` | Covers stay-live only | Does not cover | Covers | Covers stay-live only |
| `$15,000` | Covers | Covers stay-live only | Covers | Covers |

## After dated catch-up

| Credits | Current months after `$401.74` catch-up | Optimized months after `$18.24` catch-up |
| ---: | ---: | ---: |
| `$5,000` | 4.69 | 8.42 |
| `$10,000` | 9.80 | 16.88 |
| `$15,000` | 14.90 | 25.34 |

`$15,000` after dated 10-block catch-up still covers 12 current stay-live months: `12 × $979.86 + $401.74` leaves about `$2,840` before history and other excluded jobs.

Hybrid header-verify runway assumes Substreams, not RPC getLogs, carries extraction. That path is not activated. Verification CU remains. If Alchemy Free 30M CU continues beside PAYG, every-block headers above Free are `306,600,000` CU and about `$152.97`.

## Future workload exclusions

These credit figures exclude complete protocol history, V2 trade replay, V3, liquidity and candles, and trading/autopilot/agent RPC. Those jobs shorten runway further.

Dashboard-rate stay-live, if `24M` blocks/month is later confirmed, raises current 10-block PAYG to about `$1,390.92` and shortens every runway row. That sensitivity does not replace the accepted writer-rate baseline.
