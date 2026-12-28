# Alchemy technical-commercial brief v2

Discussion only. Analysis date: 2026-12-25. This brief does not authorize a plan change, credit acceptance, live probe, writer-limit change, or writer start.

Companion snapshot: inventory 2026-12-23, finalized head `144795056`, confirmed head `144795048`. Those heads are not a 2026-12-25 live observation.

The earlier brief remains at `docs/discovery/discovery-alchemy-meeting-brief-v1.md`. This v2 updates commercial runway math and keeps the same non-claims.

## Why DEXOMO needs Alchemy

DEXOMO needs a chain-4663 verification and polling transport that can serve archive headers, logs, receipts, and state reads from V2 factory start `8928` and V4 PoolManager start `9070`, then stay at the tip after catch-up. Dedicated `DISCOVERY_RPC_URL` already fail-closes away from public Robinhood RPC and trading RPC names.

Alchemy is the only currently guaranteed discovery RPC. Free defaults cannot finish the dated backlog or stay live. That is a capacity fact, not a partnership claim.

## Existing engineering achievements

Confirmed local engineering, not production activation:

- Dedicated discovery RPC fail-closed path
- Canonical header verification and reorg handling
- Bounded Alchemy live probe and independent review, previously accepted
- Read-only production cursor inventory at the dated heads
- Provider-independent adapters, quota ledger, coverage ledger, and fixture Substreams path
- Offline catch-up and stay-live models

Writer remains unstarted. Activation flags stay false. No production trading, revenue, or users are claimed.

## Actual historical backlog and live workload

| Item | Value | Class |
| --- | --- | --- |
| Live V2 cursor / resume | `122046236` / `122046229` | inventory 2026-12-23 |
| Live V4 cursor / resume | `121787235` / `121787228` | inventory 2026-12-23 |
| Catalog | 498 V2, 0 V3, 1,586 V4 | inventory |
| Live catch-up, Free 10-block | 859,427,280 CU, 795.77 h at 300 CU/s | estimate |
| Stay-live getLogs / full writer | 350.625 / 827.22 CU/s | estimate |
| Full stay-live month | 2,144,142,000 CU | estimate |
| History, events, V3 cursors | absent | inventory |
| Pre-`121266000` coverage | unproven | inventory |
| V4 retention gap | raw swaps stop at `121514685`; 87,904 later swaps unretained | inventory |

Live catch-up does not complete trades, liquidity, candles, V3, or trading eligibility.

## Expected monthly compute consumption

| Range | CU/month | Class |
| --- | ---: | --- |
| Current 10-block stay-live | 2.144B | estimate |
| 10-block stay-live + 25% headroom | 2.680B | assumption |
| Provider cap 2,000, near-head batch still 200 | 1.281B | estimate |
| Every-block headers only | 0.337B | estimate |
| Contract identification, assumed 200 lookups/day | 0.00063B | assumption |

Historical jobs are extra. V3 is unestimated.

## Requested throughput and archive/log-range capabilities

Discussion targets, not a purchase request:

- Sustained 1,000 CU/s minimum, 2,000 CU/s preferred
- Temporary backfill above stay-live, up to the later probed account burst
- `eth_getLogs` range at least 200 to 2,000 blocks on 4663
- Archive headers, logs, and receipts from 8928 and 9070
- `eth_getBlockReceipts` on 4663
- Dedicated discovery app isolated from trading

PAYG public pages list 10,000 CU/s and unlimited Robinhood `eth_getLogs` range. Those paid capabilities were not live-probed on this account.

Current writer defaults remain 10-block and 300 CU/s unless explicit capability settings are later approved. `DISCOVERY_GETLOGS_MAX_BLOCKS` and `DISCOVERY_RPC_CU_PER_SECOND` exist in current writer code; lifting them remains unauthorized.

## Credit amount and realistic runway

Credits are not granted. Hypothetical scenarios:

| Credits | Current 10-block stay-live runway | 6-month support | 12-month support |
| ---: | ---: | --- | --- |
| $5,000 | 5.10 months | Does not cover $5,879 stay-live | Does not cover $11,758 stay-live |
| $10,000 | 10.21 months | Covers stay-live only | Does not cover a full year |

Dated 10-block catch-up adds about `$402` PAYG. Assumed 2,000-block catch-up adds about `$18`. Historical jobs shorten runway further.

`$5,000` is not a six-month primary-infrastructure budget for the current writer model. `$10,000` is not a twelve-month budget.

## Temporary backfill requirements

If monthly CU and range are later sufficient, temporary higher throughput shortens wall clock:

- 859.43M CU at 2,000 CU/s: 119 h
- 36.49M CU at 2,000 CU/s: 5.1 h
- 36.49M CU at 10,000 CU/s: 1.0 h

Throughput does not reduce the CU bill.

## Potential cost reductions through Alchemy engineering assistance

Useful assistance is capability confirmation and completeness guidance: range, archive depth, receipts, CU table, 429 behavior, empty-page completeness, and discovery/trading key isolation. Assistance does not replace a later bounded probe or writer-limit approval.

Range lift without reducing stay-live overhead still leaves about 494 CU/s and about `$591`/month, because near-head windows remain 200 blocks.

## Conditions for Alchemy as primary infrastructure

Alchemy can become primary only after paid or credited monthly CU far above 30M, probed range and CU/s, archive from venue starts, receipts, dedicated-app isolation, a successful capability probe, and a separate writer-limit approval. Until then Alchemy remains the guaranteed verification RPC with Free defaults.

## Evidence classes

| Class | Examples |
| --- | --- |
| Confirmed measurement | Inventory cursors, catalog counts, previously accepted bounded probe facts |
| Documented commercial terms | Free 30M CU, 10-block, 300 CU/s; PAYG public rate card retrieved 2026-12-23 |
| Estimate | Catch-up CU, stay-live CU/s, PAYG dollars, credit runway |
| Unknown | 2026-12-25 head, paid account capabilities, credit grant, V3 start, remaining trade-replay size |

## What not to claim

- No partnership
- No approved credits
- No complete market coverage
- No active production trading
- No revenue or users
- No writer-limit lift in the meeting
- No live lastBlock as a completeness certificate
