# Independent numerical review v1

Review date: 2026-12-25. The reviewer did not author the model. No live RPC, provider request, database, credential, or git write was used.

Sizing heads remain the 2026-12-23 inventory snapshot: finalized `144795056`, confirmed `144795048`. Those heads are not a 2026-12-25 live observation. CU, RU, processed blocks, and USD were not added together.

## Verdict

The numerical package is **defensible** for the dated 2026-12-23 snapshot.

Twenty required recomputations pass against the cited figures. Alchemy Free cannot finish `859,427,280` CU catch-up or stay live at `827.22` CU/s. No `$50`–`$500` PAYG budget covers `2,144,142,000` CU. Hypothetical `$5,000` credits do not fund six stay-live months. Hypothetical `$10,000` credits fund about `10.21` months, not twelve.

The package is not a 2026-12-25 live-head measurement, a remaining-job quote for history/trades/V3, or a grant of paid capability.

## Required recomputations

| Check | Independent result | Cited result | Verdict |
| --- | --- | --- | --- |
| Confirmed head | `144795056 - 8 = 144795048` | `144795048` | PASS |
| Resumes and spans | V2 `122046229`, span `22,748,820`; V4 `121787228`, span `23,007,821` | Same | PASS |
| V2 CU from documented counts | `6,854,760×60 + 756,426×20 + 31,534×20 + 11,461×20 = 427,274,020` | `427,274,020` | PASS |
| V4 CU from documented counts | `6,930,163×60 + (765,006+31,835+11,591+8,741+1)×20 = 432,153,260` | `432,153,260` | PASS |
| Combined accepted catch-up | `859,427,280` | `859,427,280` | PASS |
| Hours at 300 CU/s | `795.77` | `795.77` | PASS |
| Stay-live getLogs | `350.625` CU/s; month `908,820,000` | Same | PASS |
| Full stay-live | month `2,144,142,000`; rate `827.22` CU/s | Same | PASS |
| Every-block headers | `336,600,000` | Same | PASS |
| PAYG stay-live | `$979.86` | Same | PASS |
| FAQ `$0.525/M` stay-live | `$1,125.67` | Same | PASS |
| Credit runway | `$5,000` → `5.10` months; `$10,000` → `10.21` months | Same | PASS |
| 6- and 12-month stay-live dollars | `$5,879.18` and `$11,758.37` from unrounded PAYG | Same | PASS |
| Graph Free days | `12.48` at 561k; `8.10` at 0.1 s blocks | Same | PASS |
| Pinax Free blocks | `14,285,714` | Same | PASS |
| Alchemy PAYG CU for `$50/$100/$250/$500` | `100M`; `200M`; `522,222,222`; `1,077,777,777` | Same | PASS |
| 200-block stay-live | `494.12` CU/s | Same | PASS |
| Catalog V2 Free worst case | `2,606,150,340` CU | Same | PASS |
| Any `$50`–`$500` PAYG budget covers stay-live? | No. `$500` buys `1,077,777,777` CU | No | PASS |
| Reconstruction delta | combined `859,427,400`; `+120` CU | disclosed; accepted snapshot kept | PASS |

`python3 analysis/infra-capacity/validate_model.py` printed `validate_model: ok`.

## Package notes after review

- `6 × $979.86` and `12 × $979.86` equal `$5,879.16` and `$11,758.32` if the rounded monthly price is treated as exact. Cited `$5,879.18` and `$11,758.37` match unrounded PAYG `$979.8639`. The runway note now states that basis.
- Stay-live month `2,144,142,000` matches daily `71,471,400`. Multiplying rounded `827.22` by `86,400 × 30` yields `2,144,154,240`.
- Liquidity model output now records both `41,680` CU one-call lower bound and `73,400` CU for V2 `getReserves` plus V4 `getSlot0` and `getLiquidity`.
- Independent reconstruction remains `+120` CU versus accepted `859,427,280`. The accepted snapshot is unchanged.
- Paid 2,000-block reconstruction is `36,489,180` versus accepted `36,489,160`.

## Source-note defects, not adopted as new snapshots

Existing discovery notes were not rewritten in this pass:

- `docs/discovery/discovery-catchup-recalculation-144795056-v1.md` moving-head growth `18,601,031` blocks. Independent: `18,601,030.25`.
- Same note fixed 800-block Free CU `912,569,360`. Independent reconstruction: `912,569,380`.
- Same note fixed 2,000-block no-overlap CU `855,573,100`. Independent reconstruction: `855,573,220`.
- Same note still says the pacer has no override. Current writer code reads `DISCOVERY_RPC_CU_PER_SECOND`.
- Same note still uses obsolete pair count `44,783`. Current catalog is `498`.
- `docs/discovery/discovery-alchemy-meeting-brief-v1.md` still uses the word “current” for sizing head `144795056`.

## Residual risks

- 2026-12-25 live head is unknown. Two-day growth of `1,122,000` blocks is a sensitivity.
- Stay-live timestamp and V4 trader lookup densities were not live-measured.
- `561,000` blocks/day and a 30-day month are modeling assumptions. A competing `~24M` blocks/month figure exists in the feasibility note.
- Writer CU table prices `eth_blockNumber` at 20; public Alchemy docs list 10.
- PAYG prices are public pages retrieved 2026-12-23. Account range, CU/s, and archive were not live-probed.
- `$5,000` / `$10,000` credit math is hypothetical. Credits are not granted.
- Unverified dRPC, Validation Cloud, Pinax, QuickNode, and Goldsky remain excluded from guaranteed coverage.
