# Independent numerical review v2

Review date: 2026-12-25. Supplementary hybrid package. The reviewer did not author the model. No live RPC, provider request, database, credential, or git write was used.

Accepted RPC baseline remains commit `e3a3349`. Sizing heads remain the 2026-12-23 inventory snapshot: finalized `144795056`, confirmed `144795048`. Those heads are not a 2026-12-25 live observation.

## First-pass verdict

The first independent pass found the package **not defensible as written** because `hybrid-strategy-v2.md` said mixed `1,000` B/block Graph Free egress bind plus Pinax Free mixed capacity does not cover `16,830,000` blocks. Independent combined capacity is `5,368,709.12 + 13,252,586 = 18,621,295.12`, which covers writer-rate monthly growth and still does not cover `24,000,000`.

That claim is corrected in this pass. The `$0` allocation policy still leaves near-head uncovered by reserving free capacity for historical slices. Pinax remains excluded from guaranteed coverage.

## Required recomputations

| Check | Independent result | Verdict |
| --- | --- | --- |
| History span | `144,786,121` | PASS |
| Dashboard rate | `800,000` blocks/day | PASS |
| Graph Free days | `12.48` and `8.75` | PASS |
| Pinax Free / Pro / combined free | `14,285,714` / `114,285,714` / `21,285,714` | PASS |
| Pinax Pro vs history | `114,285,714 < 144,786,121` | PASS |
| Graph Scaling dedicated history vs history+tip | dedicated yes; same-month no | PASS |
| Egress binds | Free binds at `1,000` B/block; Scaling binds at `4,000` B/block | PASS |
| Scaling history egress threshold | about `3,708` B/block | PASS |
| Pinax mixed Free at `1,000` B/block | `13,252,586` | PASS |
| Stay-live reconstruction | daily `71,471,400`; overhead buckets sum to `41,177,400` | PASS |
| 10% header sample vs Free | `33,660,000 > 30,000,000` | PASS |
| History every-block headers | `2,895,722,420` CU | PASS |
| Credit runway | `$5k/$10k/$15k` months match `$979.86` / `$591.34` / `$166.47` | PASS |
| `$15k` covers 12 current months; `$5k` does not cover 6 | PASS | PASS |
| `$250` leftover `$101`; Scaling + Free-offset headers `$252.97` | PASS | PASS |
| Combined free processing-only vs 16.83M / 24M | covers 16.83M theoretically; not 24M | PASS |
| Mixed `1,000` B/block combined vs 16.83M | `18,621,295` covers | PASS after correction |
| Accepted RPC figures preserved | catch-up `859,427,280`; stay-live `2,144,142,000` | PASS |
| Units, evidence labels, credits | separate; Scaling owner dashboard; overage unknown; credits not granted | PASS |

`validate_model.py` and `validate_hybrid.py` print `ok`. The hybrid validator now asserts the mixed combined 16.83M inequality.

## Remaining notes

- Graph Free egress bind exact value is `5,368,709.12` blocks at `1,000` bytes/block.
- Free 30M CU supports about `8.9%` writer-rate header sample, not `10%`.
- Default sensitivity slots use `5%` replay, so `history_capacity` billed history is `152,025,427`. Dedicated-history month tables that omit replay are a separate case.
- `model.py` and the v1 README still name repository baseline `6ae758d`. Hybrid meta preserves accepted figures from `e3a3349`.
- Binary `1,024` B/block plus assumed 10% Pinax RPC is a different mixed case from processing-plus-egress at `1,000` B/block.

## Residual risks

- 2026-12-25 live head is unknown.
- Graph Scaling terms are owner dashboard evidence.
- Pinax remains live-unverified; overage unknown.
- Agent 4 multiplier, egress, and replay remain defaults until filled.
- At 10% replay, Scaling dedicated history `159.3M` exceeds `155M`.
- Timestamp and V4 trader densities remain assumptions.
- Credits are hypothetical. Runway excludes history, trades, V3, liquidity, and trading RPC.

## Overall verdict after correction

The supplementary package is **defensible** as a dated offline hybrid analysis after the mixed-capacity correction. It is not live-verified capacity, not a grant of paid plans, and not a replacement of the accepted `e3a3349` RPC baseline.
