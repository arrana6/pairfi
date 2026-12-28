# Alchemy technical-commercial brief v3

Discussion only. Analysis date: 2026-12-25. Accepted RPC baseline `e3a3349`. This brief does not authorize a plan change, credit acceptance, live probe, writer-limit change, stream activation, or writer start.

Companion snapshot: inventory 2026-12-23, finalized head `144795056`, confirmed head `144795048`. Those heads are not a 2026-12-25 live observation.

v2 remains at `docs/infra-capacity/alchemy-meeting-brief-v2.md`. This v3 adds optimized hybrid scenarios and keeps the same non-claims.

## Why DEXOMO needs Alchemy

DEXOMO still needs a chain-4663 verification transport for archive headers, logs, receipts, and state reads from blocks `8928` and `9070`. Hybrid Substreams can later carry extraction. Alchemy remains the guaranteed verification RPC unless a later second source is probed.

Alchemy Free cannot finish dated catch-up or stay live. That is a capacity fact, not a partnership claim.

## Existing engineering achievements

Unchanged from v2: fail-closed discovery RPC, canonical verification, previously accepted bounded probe, dated cursor inventory, provider-independent adapters, offline models. Writer unstarted. Flags false. No production trading, revenue, or users claimed.

## Dated backlog and live workload

Accepted figures remain:

- Live catch-up `859,427,280` CU, `795.77` h at 300 CU/s
- Stay-live `827.22` CU/s, `2,144,142,000` CU/month
- Catalog 498 V2 / 0 V3 / 1,586 V4
- History, events, and V3 cursors absent

Optimized larger-range RPC stay-live is `1,280,763,000` CU/month if the near-head batch remains 200. Hybrid extraction can move getLogs off Alchemy, leaving verification CU.

## Expected monthly compute, optimized scenarios

| Scenario | CU/month | Class |
| --- | ---: | --- |
| Current 10-block RPC stay-live | 2.144B | accepted estimate |
| Larger-range RPC stay-live | 1.281B | accepted estimate; paid range unprobed |
| Every-block header verification, writer rate | 0.337B | estimate |
| Every-block header verification, 24M blocks/month | 0.480B | sensitivity |
| 10% header sample, writer rate | 0.034B | assumption; sample rate unchosen |

If Graph dashboard `~24M` blocks/month is later confirmed, current RPC stay-live rises to about `3.058B` CU/month. That sensitivity does not replace the accepted writer-rate model.

## Requested capabilities

Unchanged discussion targets: 1,000 CU/s minimum, 2,000 preferred, temporary backfill burst, `eth_getLogs` range 200 to 2,000, archive from 8928/9070, `eth_getBlockReceipts`, dedicated discovery app.

Hybrid operation adds: reliable archive headers and receipts for sampled or every-block verification, and confirmation that verification traffic can be isolated from any later extraction path.

Paid range and CU/s remain unprobed on this account. Writer defaults stay Free unless later capability settings are approved.

## Credit runway

Credits are not granted.

| Credits | Current 10-block months | Optimized 200-block months | Hybrid header-verify months |
| ---: | ---: | ---: | ---: |
| `$5,000` | 5.10 | 8.46 | 30.04 |
| `$10,000` | 10.21 | 16.91 | 60.07 |
| `$15,000` | 15.31 | 25.37 | 90.11 |

`$5,000` still does not fund six months of current 10-block stay-live. `$15,000` funds about 15.3 current stay-live months before history, trades, V3, liquidity, and trading RPC.

## Temporary backfill

CU/s changes duration, not the CU bill. Dated 10-block catch-up remains about `$402` PAYG. Assumed 2,000-block catch-up remains about `$18`. Hybrid history can later use Graph or Pinax processed blocks, with Alchemy verifying samples.

## Engineering assistance that would reduce cost

Capability confirmation remains the valuable item: range, archive, receipts, CU table, empty-page completeness, and key isolation. Assistance does not replace a later bounded probe.

Safe writer optimizations such as hash-checked timestamp coalescing are DISCUSSION REQUIRED and are not requested as silent limit lifts.

## Conditions for Alchemy as primary or verification provider

Alchemy can be the primary RPC provider only after paid monthly CU, probed range and CU/s, archive, receipts, isolation, and a separate writer-limit approval.

Alchemy can be the hybrid verification provider with a smaller CU envelope, still requiring archive, receipts, and fail-closed completeness. Free 30M CU buys `1,500,000` header reads, about `8.9%` of writer-rate monthly blocks. A `10%` sample is `33,660,000` CU and does not fit Free. Free cannot support every-block header verification of monthly chain growth.

## Remaining uncertainties

- 2026-12-25 live head
- Writer-rate `561,000` blocks/day versus dashboard `~24M` blocks/month
- Paid account capabilities
- Credit grant
- Graph Scaling independent commercial verification
- Pinax live capability and overage semantics
- Substreams multipliers, egress bytes, and replay overhead
- V3 start and remaining trade-replay size

## What not to claim

- No partnership
- No approved credits
- No complete market coverage
- No active production trading
- No revenue or users
- No writer-limit lift in the meeting
- No live lastBlock as a completeness certificate
