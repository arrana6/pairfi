# Canonical verification cost drivers v2

Analysis date: 2026-12-25. Accepted RPC baseline `e3a3349`. Canonical integrity, commit fencing, reorg protection, coverage accounting, and trading eligibility stay intact.

## Accepted stay-live decomposition

Writer-rate stay-live reconstructs exactly from `lib/discovery/alchemy-catchup-budget.ts` at `561,000` blocks/day and a 10-block getLogs cap:

| Driver | Daily CU | Basis |
| --- | ---: | --- |
| GetLogs, 3 kinds, 3× reconcile | `30,294,000` | accepted getLogs-only stay-live |
| Window headers, 2 venues × 65 | `7,293,000` | source-backed stay-live helper |
| Head reads, 2 venues × 2 per window | `224,400` | `HEAD_READS_PER_WINDOW = 2` |
| Timestamps, 2 venues × every block | `22,440,000` | assumed 1 read per scanned slot per venue |
| V4 trader lookups, 1 per block | `11,220,000` | assumed density; live unmeasured |
| Total | `71,471,400` | accepted daily stay-live |

Overhead `41,177,400` CU/day is headers + heads + timestamps + V4 trader lookups. Residual under the accepted budget model is `0`. Near-head timestamp and trader densities remain assumptions and are `33,660,000` of that overhead.

Stay-live bills `65` headers per venue window. Catch-up reconstruction bills `66` when span `> 64`. If stay-live used `66`, header CU would rise by `112,200` CU/day. That is a model-versus-writer sensitivity, not a rewrite of accepted `71,471,400`.

The accepted overhead excludes 8-block stay-live overlap, reorg rereads, retry headroom, and search lookups. Those costs stay outside the residual.

## RPC-only versus hybrid drivers

RPC-only stay-live pays getLogs plus the overhead above.

Hybrid Substreams extraction can remove most getLogs from the verification RPC. It does not remove canonical proof. Remaining hybrid drivers:

- every-block or sampled header/hash verification
- reorg rewind within the 64-block bound
- receipt identity for logs used as coverage
- checkpoint and fence writes
- StateView / `eth_call` liquidity reads
- gap accounting

Substreams output is not canonical proof.

Historical verification and near-head verification stay separate. History can use selective samples on already-proven islands. Near-head still needs parent-link checks, mismatch fetches, and fail-closed gaps.

## Safe optimizations, not adopted

| Optimization | Writer-rate 10-block daily CU | PAYG USD/month | Integrity constraint |
| --- | ---: | ---: | --- |
| Accepted current | `71,471,400` | `$979.86` | baseline |
| Hash-checked timestamp coalesce across V2/V4 | `60,251,400` | `$828.39` | timestamps only after canonical header hash match |
| Plus coalesced window headers | `56,604,900` | `$779.17` | one header read still hash-checked |
| Plus receipt `from` after identity proof | `45,384,900` | `$627.70` | receipts must cover log identity; trader eligibility unchanged. If receipts are fetched only to replace tx lookups, the swap is CU-neutral at 1 receipt per block |

These rows are DISCUSSION REQUIRED. They are not runtime changes.

A number-only header or timestamp cache is not identity. Cache hits are valid only after hash and parent-hash match. Cross-venue header coalescing can save up to `3,646,500` CU/day after both journals hash-check independently. Each projector keeps its own checkpoint. Catch-up verification for the dated live gaps is `32,331,900` CU, a one-time job. Stay-live overhead exceeds that bill in one day because near-head timestamps and V4 trader lookups are modeled per slot.

Sampled historical verification can reduce archive CU. Sample rate `10%` is an assumption from the earlier hybrid review and is unchosen for adoption. Every-block near-head hash verification remains the conservative path until a later integrity review.

## Rejected cost cuts

- Dropping 3× `getLogsSafe` reconcile without an independent completeness proof
- Skipping checkpoint hashes or reorg rewind
- Treating Substreams or a live lastBlock as completeness
- Advancing cursors over unscanned trade or history gaps
- Weakening unknown-pool fail-closed handling
- Relaxing trading eligibility
- Merging discovery and trading quota
- Parent-link of Substreams headers with no RPC sample or mismatch fetch
- Treating the 219,026-row `CanonicalBlock` sample as parent-linked history
- Caching headers or timestamps by number without a hash match
- Taking receipt or stream `from` without identity proof

## Agent 4 and Agent 5 slots

Agent 4 can replace default multiplier, egress bytes/block, replay fraction, and shared-module billing in `sensitivity-inputs.json`.

Agent 5 can mark Graph Scaling independently verified, record Pinax overage semantics, and set live-verified flags. Until then Graph Scaling stays owner dashboard evidence and Pinax stays unverified.
