# Optimized hybrid infrastructure strategy v2

Supplementary analysis dated **2026-12-25**. Accepted RPC baseline: commit `e3a3349`. This note does not rebuild or replace that dated RPC workload model.

Sizing heads remain the 2026-12-23 inventory snapshot: finalized `144795056`, confirmed `144795048`. Those heads are not a 2026-12-25 live observation.

No live requests, streams, purchases, runtime changes, or production database access.

## Evidence classes

| Class | Meaning in this note |
| --- | --- |
| Theoretical capacity | Arithmetic from allowances and labeled assumptions |
| Documented allowance | Graph Free, Pinax Free prices, Alchemy Free |
| Owner dashboard evidence | Graph Scaling and Pinax Pro figures reported by the owner |
| Offline-tested | Accepted RPC writer model and fixture Substreams adapters |
| Live-verified | None in this supplementary pass |

Owner-reported Graph Market Scaling: `$100`/month, `155M` processed blocks, `500 GiB` egress, `15` workers, `5` streams. This is dashboard evidence, not independently verified commercial terms.

Pinax Pro: `$49`/month with `$200` included usage. Shared processing, RPC, and egress draw from that included usage. Overage billing semantics are unknown and are not assumed.

## Accepted RPC baseline, preserved

| Item | Accepted value |
| --- | --- |
| Live catch-up, Free 10-block | `859,427,280` CU |
| Assumed 2,000-block catch-up | `36,489,160` CU |
| Stay-live 10-block | `827.22` CU/s, `2,144,142,000` CU/month, `$979.86` PAYG |
| Stay-live 200-block | `494.12` CU/s, `1,280,763,000` CU/month, `$591.34` PAYG |

The current RPC-only writer remains a supported method. It is not treated here as the final operating architecture.

## Chain-rate reconciliation

| Scenario | Blocks/day | Blocks/month | Evidence |
| --- | ---: | ---: | --- |
| Writer / offline model | `561,000` | `16,830,000` | accepted v1 rate |
| Graph dashboard network growth | `800,000` | `24,000,000` | owner dashboard / feasibility note `~24M` |

Impact:

- Graph Free `7M` blocks covers `12.48` days at `561,000`/day and `8.75` days at `800,000`/day.
- Combined theoretical free processed blocks, Graph Free plus Pinax Free processing-only, are `21,285,714`. That exceeds `16.83M` and falls short of `24M`.
- Stay-live CU scales with block rate. At the dashboard rate, reconstructed 10-block stay-live is `1,179.63` CU/s and `$1,390.92` PAYG. That is a sensitivity. It does not replace accepted `827.22` CU/s.
- Every-block header verification is `336,600,000` CU/month at the writer rate and `480,000,000` CU/month at `24M` blocks.

Until a live chain-rate measurement exists, both scenarios stay in the model. `sensitivity-inputs.json` can later take an observed monthly rate.

## Historical extraction versus near-head coverage

History from factory start `8928` through confirmed head `144795048` is `144,786,121` blocks. Near-head is monthly chain growth. These jobs stay separate.

| Plan | Dedicated history months, multiplier 1, no replay | Covers writer-rate tip? | Covers 24M tip? |
| --- | ---: | --- | --- |
| Graph Free 7M | 20.68 | No | No |
| Pinax Free 14.29M, egress ignored | 10.14 | No | No |
| Combined free 21.29M | 6.80 | Theoretical yes | No |
| Graph Scaling 155M | 0.93 | Yes | Yes |
| Pinax Pro 114.29M | 1.27 | Yes | Yes |

Graph Scaling can finish dedicated history in one month at multiplier 1. It cannot finish `144.8M` history and `16.83M` near-head in the same month. Pinax Pro cannot finish dedicated history in one month at multiplier 1.

Default sensitivity slots, until Agent 4 fills measurements: multiplier `1.0`, replay `5%`, egress `1,000` bytes/block. With `5%` replay, dedicated Graph Free history becomes `21.72` months.

## Combined free-first Substreams capacity

Non-overlapping allocation:

1. Graph Free takes historical slices only.
2. Pinax Free, if later verified, takes remaining historical slices.
3. Near-head stays uncovered at `$0` rather than duplicating ranges.
4. Alchemy Free remains the verification RPC.

Pinax remains excluded from guaranteed coverage. Combined free capacity is theoretical.

At `1,000` bytes/block, Graph Free binds on **egress**: `5 GiB / 1,000 = 5,368,709` blocks, below the `7M` processed-block allowance. At `200` bytes/block, processed blocks bind first. Graph Scaling `500 GiB` still binds on processed blocks at `1,000` bytes/block, and binds on egress at `4,000` bytes/block (`134,217,728` blocks). Filtered payloads are therefore a first-order capacity fact.

Pinax Free `$25` buys `14,285,714` blocks if spent entirely on processing. Mixed processing plus `1,000` bytes/block egress falls to `13,252,586` blocks. History egress at `1,000` bytes/block is about `$19.75`, so a full-history Pinax pass cannot also spend the entire included usage on processing. Shared-ledger math is required. No overage is assumed; exhaustion is a hard stop unless later evidence says otherwise.

The accepted v1 comparison said Pinax Pro `$200` could buy one full-history pass at multiplier 1. Independent arithmetic: `114,285,714 < 144,786,121`. Pinax Pro needs more than one dedicated month for history even before egress.

RPC verification stays a separate CU bill. Alchemy Free `30M` CU buys `1,500,000` header reads, about `8.9%` of writer-rate monthly blocks and `6.25%` of `24M` blocks. Every-block header verification does not fit Alchemy Free. A `10%` writer-rate sample is `33,660,000` CU and also exceeds Free. History every-block headers are `2,895,722,420` CU.

## Cost comparison

Cash figures below convert only where a documented or owner-reported USD price exists. Native units stay beside the cash column.

| Architecture | Cash USD/month | Native remainder | Near-head |
| --- | ---: | --- | --- |
| Current Alchemy RPC-only | `$979.86` PAYG | `2.144B` CU | Free cannot; PAYG can if monthly CU exists |
| Optimized larger-range Alchemy RPC | `$591.34` PAYG | `1.281B` CU | Paid range unprobed |
| Graph Scaling + Alchemy verification | `$100` plus verification CU | `155M` processed blocks; `336.6M` header CU | Dedicated month yes |
| Pinax Pro + Alchemy verification | `$49` plus verification CU | `$200` shared included usage | Dedicated month yes; live unverified |
| Graph + Pinax combined free-first | `$0` | `7M` + theoretical `14.29M` blocks | Processing-only theoretical tip at 16.83M. Mixed processing plus egress at `1,000` B/block is `18,621,295` blocks and covers 16.83M theoretically, not 24M. Adding assumed 10% Pinax RPC at `1,024` B/block drops combined capacity to about `15.28M` and does not cover 16.83M. Pinax remains unverified. |

`$50` / `$100` / `$250` / `$500` hybrid budgets:

| Budget | Configuration | History + tip same month? |
| ---: | --- | --- |
| `$0` | Free historical slices, Alchemy Free verification at or below ~8.9% writer-rate headers | No. Policy keeps free capacity on history. Mixed arithmetic could cover 16.83M tip only if Pinax is later verified and free capacity is assigned to tip instead of history. |
| `$50` | Pinax Pro if later verified | No. Tip yes, full history no |
| `$100` | Graph Scaling owner-reported | No. History or tip, not both. Scaling history fits egress only while payload `≤ 3,708` bytes/block |
| `$250` | Graph Scaling + Pinax Pro, non-overlapping | Extraction yes at multiplier 1 if both plans are live. Scaling plus every-block header PAYG is `$252.97` with Free offset and does not fit `$250` |
| `$500` | Same plus leftover PAYG verification | Yes. Leftover `$351` buys `746,666,666` PAYG CU, enough for `336.6M` header CU and not enough for 200-block stay-live |

Purchases are unauthorized. First paid upgrade: at `$50`, Pinax Pro after live verification, because Graph Scaling `$100` does not fit. At `$100`, Graph Scaling if dashboard terms later verify, because `155M` blocks can finish dedicated history when payload `≤ 3,708` bytes/block. Until Scaling terms are independently verified, Pinax Pro remains the documented historical upgrade, with the one-month history-fit correction above.

## Reproduce

```bash
python3 analysis/infra-capacity/hybrid_model.py
python3 analysis/infra-capacity/validate_hybrid.py
```

Agent 4 and Agent 5 findings go into `analysis/infra-capacity/sensitivity-inputs.json`. Null fields keep the labeled defaults.
