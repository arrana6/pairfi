# Free-first workload allocation v1

Analysis date: 2026-12-25. Proposal only. No routing, quota, or writer change is authorized.

## Allocation rules

- Allocate by verified capability and native unit economics.
- Keep historical extraction separate from near-head coverage.
- Do not process the same block range on two billable paths unless the second path is a bounded verification sample.
- Respect provider units, shared allowances, and rate limits.
- Exclude unverified capacity from guaranteed coverage.
- On exhaustion: pause, keep checkpoints, record gaps, fail closed.

## Proposed $0 allocation

| Workload | Primary | Verification | Excluded |
| --- | --- | --- | --- |
| Near-head canonical headers and fail-closed checks | Alchemy Free, dedicated discovery RPC | Bounded second-source samples only after a later probe approval | Public Robinhood RPC; trading RPC |
| Live V2/V4 catch-up | Do not start on Free. 859.43M CU exceeds 30M/month and 300 CU/s cannot close a moving head | n/a | Silent public fallback |
| Historical catalog / filtered logs | Graph Free Substreams, after later stream approval, shared V2/V3/V4 module | Alchemy Free sampled headers/receipts | Unverified Pinax, dRPC, Validation Cloud |
| Historical gap repair | Same historical path, explicit `recoverGap` | Alchemy sampled receipts | Cursor jumps |
| Liquidity / StateView / metadata | Alchemy Free `eth_call` within remaining monthly CU after P0/P1 reservations | none | Treating raw logs as USD liquidity |
| Contract identification | Isolated read-path RPC, not trading send | chain-id check | Trading quota |
| Trading / Uniswap | Separate trading domain, 6 RPS | n/a | Discovery indexing budget |
| QuickNode / Goldsky | Disabled until hard limits exist | n/a | Unconfirmed credits |
| dRPC / Validation Cloud / Pinax | Fixture only until probes confirm cutoff and methods | n/a | Guaranteed coverage |
| Chainstack | Limited documented 3M RU, extra usage disabled, after confirmation | Full-node only | Archive until paid Growth and approval |

P0–P4 remain scheduling priorities only. They do not reorder the engineering ledger.

## Duplicate-processing controls

- One shared Substreams module for V2/V3/V4 rather than three venue streams, once a stream is approved.
- Historical cursors stay independent of live cursors.
- Verification samples a subset of historical blocks; it does not re-index the same range as a second primary.
- Request coalescing for repeated `eth_blockNumber` and header reads.
- Cache immutable historical headers after hash verification.

## Meaningful $0 coverage

At zero paid spending, DEXOMO can maintain:

- offline engineering and fixture validation
- later bounded capability probes, each separately approved
- incomplete historical slices within Graph Free 7M processed blocks/month, after stream approval
- sparse Alchemy Free verification within 30M CU/month and 300 CU/s
- explicit incomplete coverage for users and downstream jobs

At zero paid spending, DEXOMO cannot maintain:

- live catch-up to the dated confirmed head
- unrestricted stay-live indexing
- complete protocol history
- verified USD liquidity
- V3 coverage
- trading eligibility based on complete discovery

## Degraded operation

| Condition | Behavior |
| --- | --- |
| Alchemy Free 70/85/95 bands | Proposed evaluation defaults only. Reduce P4, then P3/P2, reserve P0/P1. |
| Alchemy monthly CU exhausted | Discovery historical verification pauses. Checkpoints stay. Gaps recorded. |
| Graph 7M blocks or 5 GiB egress exhausted | Historical extraction pauses. Near-head verification continues only within Alchemy remaining CU. |
| Unverified provider error or unknown cutoff | Provider stays disabled. No failover onto it. |
| All eligible providers exhausted | Affected processing pauses. Downstream freshness/completeness fails closed. |
| Reorg | Preserve checkpoints, rewind within the existing bound, do not mark gapped coverage complete. |

Quota exhaustion is a coverage event, not a reason to weaken canonical integrity.
