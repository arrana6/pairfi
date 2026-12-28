# Provider-independent free-first strategy v3

Supplementary analysis dated **2026-12-28**. Accepted RPC baseline: commit `e3a3349`. Accepted hybrid baseline: commit `1a096d1`. This note does not rebuild or replace those models.

Owner decision: the Alchemy partnership meeting is cancelled, and Alchemy will not support DEXOMO. That changes commercial assumptions. The accepted technical baseline is unchanged.

Sizing heads remain the 2026-12-23 inventory snapshot: finalized `144795056`, confirmed `144795048`. Those heads are not a 2026-12-28 live observation. Five modeled days after the inventory are `2,805,000` writer-rate blocks or `4,000,000` dashboard-rate blocks. That growth is a sensitivity, not a new head.

No live requests, streams, purchases, runtime changes, production database access, push, or deployment.

## Strategy

The primary strategy is a sustainable provider-independent, free-first architecture.

Priority:

1. Verified free-provider capacity.
2. Shared Substreams historical and near-head ingestion.
3. Provider diversification and capability-based routing.
4. Minimum-cost paid expansion only when necessary and justified.
5. Self-hosted infrastructure feasibility as a longer-term alternative.

Alchemy may remain an optional RPC adapter. This pass does not assume credits, partnership support, commercial discounts, or engineering assistance. Alchemy PAYG remains an optional cost comparison.

## Evidence classes

| Class | Meaning in this note |
| --- | --- |
| Theoretical capacity | Arithmetic from allowances and labeled assumptions |
| Documented allowance | Graph Free, Pinax prices, Alchemy Free/PAYG, Agent 4/5 notes |
| Owner dashboard evidence | Graph Scaling `$100` / `155M` / `500 GiB`; Pinax Pro `$49` / `$200` |
| Agent 4 paid reference | Graph Scaling overage `$3`/M blocks and `$175`/TiB |
| Offline-tested | Accepted RPC/hybrid models and Agent 4 shared package fixtures |
| Live-verified | Alchemy Free RPC from the earlier accepted pass. No new live verification here. |

Unverified allowances are excluded from guaranteed capacity.

## Accepted figures, preserved

| Item | Accepted value |
| --- | --- |
| Live catch-up, Free 10-block | `859,427,280` CU |
| Assumed 2,000-block catch-up | `36,489,160` CU |
| Stay-live 10-block | `827.22` CU/s, `2,144,142,000` CU/month, `$979.86` PAYG |
| Stay-live 200-block | `494.12` CU/s, `1,280,763,000` CU/month, `$591.34` PAYG |
| History from `8928` | `144,786,121` blocks |
| Combined free mixed `1,000` B/block | `18,621,295` blocks, theoretical, Pinax unverified |

## Verified free capacity versus complete coverage

Live-verified free capacity in the accepted record is Alchemy Free RPC: `30,000,000` CU/month, `10`-block `eth_getLogs`, `300` CU/s. That buys `1,500,000` header reads, about `8.9%` of writer-rate monthly blocks and `6.25%` of `24M` blocks.

Documented Graph Free quota is `7,000,000` processed blocks and `5 GiB` egress. The stream is not live-verified. At the default `1,000` bytes/block assumption, Graph Free binds on egress at `5,368,709` blocks.

Guaranteed `$0` planning therefore cannot:

- finish `144,786,121` history blocks in one month
- cover writer-rate near-head `16,830,000` or dashboard `24,000,000`
- finish dated live catch-up
- stay live on the current RPC writer
- every-block verify headers

History gap after one Graph Free month at `1,000` bytes/block: `139,417,412` blocks, about `26.97` months. If Graph Free is reserved for history, the near-head gap is the full monthly growth. If Graph Free is assigned to tip instead, the writer-rate near-head gap is `11,461,291` blocks and the dashboard gap is `18,631,291` blocks.

Theoretical combined free capacity, Graph Free plus unverified Pinax Free mixed at `1,000` bytes/block, remains `18,621,295` blocks. That covers `16.83M` tip theoretically and does not cover `24M`. Pinax stays excluded from guarantee. Even that theoretical combined month leaves a history gap of `126,164,826` blocks.

## Zero-paid workloads

At zero paid spending, DEXOMO can run:

- offline engineering and fixture validation
- incomplete historical slices within documented Graph Free quota after later stream approval
- sparse Alchemy Free verification within `30M` CU/month and `300` CU/s
- explicit incomplete coverage and gap accounting
- development and disposable staging proofs

At zero paid spending, DEXOMO cannot run:

- complete protocol history in one month
- continuous near-head coverage
- dated live V2/V4 catch-up
- current 10-block stay-live
- every-block header verification
- complete V2/V3/V4 market coverage

Pinax, dRPC, Validation Cloud, QuickNode, and Goldsky stay excluded from `$0` guarantee.

## Shared Substreams findings from Agent 4

Agent 4 implemented shared package `dexomo-discovery-filtered-v1` for Graph and Pinax. Results are offline-tested. Live-verified streams: none.

- Shared versus separate offline estimate: `1,000` versus `3,000` processed blocks for `1,000` source blocks. Billing multipliers remain unverified.
- Graph endpoint documented: `mainnet.robinhood.streamingfast.io:443`
- Pinax endpoint documented: `robinhood.substreams.pinax.network:443`
- Pinax Sepolia Substreams refused
- Back-processing can bill history before the requested start unless module `initialBlock` equals the request start
- `--limit-processed-blocks` is a preflight estimate reject, not a mid-stream kill
- Pinax Free workers are fixed at `5`
- November 2026 Graph Market figures documented about `24.0M` new Robinhood blocks and `108` ms average block time
- Substreams is not a self-hosted substitute

Default sensitivity remains multiplier `1.0`, egress `1,000` bytes/block, replay `5%`, because Agent 4 did not measure those live values. With `5%` replay, billed history is `152,025,427` blocks. Graph Scaling still fits dedicated history at multiplier 1. Same-month billed need becomes `169,696,927` writer-rate blocks, above `155M`.

## Minimum spending for complete coverage

Purchases are unauthorized. Figures below are planning costs if later verification succeeds.

| Coverage target | Minimum monthly cash | Native remainder | Evidence |
| --- | ---: | --- | --- |
| Complete history and continuous, cheapest monthly cash, sequenced | `$49` | Pinax Pro mixed `106.02M` blocks/month; history in two months | Documented price; live unverified; overage unknown |
| Complete history in one dedicated month, then continuous | `$100` | Graph Scaling `155M` blocks | Dashboard / Agent 4 paid reference; not independently verified |
| Complete history and continuous, same month, no overage assumed | `$149` | Scaling `155M` + Pinax Pro `114.3M` | Both unverified live; Pinax overage unknown |
| Same month if Scaling overage later verifies, writer rate, `1,000` B/block | `$119.85` | `6,616,121` extra blocks at `$3`/M; egress fits `500 GiB` | Agent 4 paid reference |
| Same month if Scaling overage later verifies, dashboard rate | `$141.36` | `13,786,121` extra blocks | Agent 4 paid reference |
| Continuous canonical, Pinax Pro tip month, every-block headers | `$201.97` | Pro covers tip if later verified; `336.6M` header CU, Free offset | Optional Alchemy PAYG comparison |
| Continuous canonical, sequenced tip month, every-block headers | `$252.97` | `336.6M` header CU, Free offset | Optional Alchemy PAYG comparison |
| Continuous canonical, same month, every-block headers | `$301.97` | extraction `$149` + header PAYG `$152.97` | Optional Alchemy PAYG comparison |
| History every-block headers | `$1,304.58` PAYG after Free offset | `2,895,722,420` CU | Separate from continuous headers |
| History month, Scaling + every-block history headers | `$1,404.58` | `155M` blocks + history header CU | Optional Alchemy PAYG comparison |
| Optional RPC-only stay-live | `$979.86` | `2.144B` CU | Accepted PAYG comparison; history separate |

Pinax Pro `$49` can cover a dedicated tip month if later verified. It cannot finish `144.8M` history in one month at multiplier 1 (`114,285,714 < 144,786,121`). Mixed `1,000` B/block Pinax Pro capacity is `106,020,692` blocks/month, so two mixed months cover history.

Canonical complete rows above price continuous every-block headers. History every-block headers are `2,895,722,420` CU, `$1,318.08` PAYG, or `$1,304.58` with Free offset. Sampled historical verification remains DISCUSSION REQUIRED.

Graph Scaling `155M` can finish dedicated history at multiplier 1 when payload `≤ 3,708` bytes/block. It cannot finish history and writer-rate tip in the same month without overage or a second plan: `144,786,121 + 16,830,000 = 161,616,121 > 155,000,000`.

Sampled verification on Alchemy Free remains DISCUSSION REQUIRED. A `10%` writer-rate sample is `33,660,000` CU and exceeds Free.

## Monthly operating scenarios without credits

No hypothetical Alchemy credits are included.

| Scenario | Cash USD/month | Complete history | Continuous | Every-block verification |
| --- | ---: | --- | --- | --- |
| `$0` free-first | `$0` | No | No | No |
| Pinax Pro sequenced extraction | `$49` | Two mixed months | Later months | No |
| Graph Scaling sequenced extraction | `$100` | Dedicated month | Later months | No |
| Simultaneous extraction | `$149` | Yes at multiplier 1 | Yes | No |
| Continuous canonical sequenced tip month | `$252.97` | Prior month | Yes | Continuous yes; history headers separate |
| Continuous canonical simultaneous | `$301.97` | Yes | Yes | Continuous yes; history headers separate |
| History every-block headers | `$1,304.58` | n/a | n/a | History headers only |
| Optional Alchemy RPC-only stay-live | `$979.86` | Separate job | Yes if PAYG CU exists | Included in stay-live model |

Dashboard-rate every-block headers are `480,000,000` CU, `$231.00` PAYG, or `$217.50` with Free offset. Those are sensitivities. They do not replace accepted writer-rate figures.

## Cheapest sustainable recommendation

1. Operate at `$0` for development, incomplete Graph Free historical slices after later approval, sparse Alchemy Free verification, and explicit gaps.
2. Keep shared Substreams as the extraction path. Do not duplicate ranges across Graph and Pinax.
3. Route by verified capability. Keep unverified providers fail-closed.
4. First paid extraction, if funding appears and terms verify: Pinax Pro `$49` sequenced across two history months, or Graph Scaling `$100` if one-month history is required.
5. Same-month complete extraction: Graph Scaling plus Pinax Pro `$149`, or Scaling plus documented overage if that overage later verifies and is cheaper.
6. Canonical coverage still needs a verification RPC. Alchemy PAYG is optional. Continuous every-block headers are `$152.97` PAYG after Free offset at the writer rate. History every-block headers are a separate `$1,304.58` PAYG bill after Free offset.
7. Keep self-hosting deferred until a real monthly quote exists.

Do not treat unverified free allowances as a substitute for paid complete coverage. Do not weaken canonical integrity, fencing, reorg protection, coverage accounting, or trading eligibility to save cost.

## Ledger

The production sequence in `docs/discovery/discovery-provider-independence-ledger-v1.md` is unchanged: flags false, writer unstarted, trading RPC isolated, later approvals remain separate.

DISCUSSION REQUIRED, not adopted: any change to activation order, first paid upgrade, sample rate, or Plan C start.

## Reproduce

```bash
python3 analysis/infra-capacity/free_first_model.py
python3 analysis/infra-capacity/validate_free_first.py
```

Accepted baselines remain:

```bash
python3 analysis/infra-capacity/model.py
python3 analysis/infra-capacity/validate_model.py
python3 analysis/infra-capacity/hybrid_model.py
python3 analysis/infra-capacity/validate_hybrid.py
```
