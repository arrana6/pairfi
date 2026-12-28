# Verified provider capacity v3

Analysis date: **2026-12-28**. Agent 5 remaining-provider note retrieved 2026-12-25. Agent 4 Substreams note is local engineering. No live probe in this pass.

Do not add CU, RU, requests, processed blocks, egress, and USD. Unverified allowances are not guaranteed capacity.

## Evaluation

| Provider | Native unit | Documented allowance | Live-verified? | Guaranteed for coverage? | Honest role |
| --- | --- | --- | --- | --- | --- |
| Alchemy | CU | Free `30M` CU/month; PAYG `$0.50`/M then `$0.45`/M | Free RPC previously live-verified | Yes, as optional verification RPC within Free defaults | Optional adapter. No credits, partnership, discounts, or engineering assistance. |
| The Graph | processed blocks + egress | Free `7M` / `5 GiB`. Scaling `$100` / `155M` / `500 GiB`. Agent 4 overage `$3`/M and `$175`/TiB | No | No. Documented quota; stream unverified | Primary shared Substreams path after later approval |
| Pinax | shared USD | Free `$25`. Pro `$49` / `$200` included | No | No | Optional second Substreams path after live verification |
| Chainstack | RU | Free `3M` RU, extra usage disabled. Growth `$49` archive | No Agent 1 live note found | No | Limited documented full-node RPC pending confirmation |
| dRPC | CU | Free `50M` CU. Agent 5: Free archive No; Free-key access conflicting; cutoff unknown | No | No | Excluded |
| Validation Cloud | CU | Free `50M` CU. Documented archive, `2,000`-block logs, getLogs `80` CU | No | No | Stronger documented RPC candidate than dRPC Free; still unprobed |
| QuickNode | credits | Trial `10M` credits. Remaining credits and hard limits unconfirmed | No | No | Disabled |
| Goldsky | credits | Starter `$100` one-time. Remaining and expiry unknown | No | No | Disabled. Starter cannot be assumed to run Raw Blocks plus Raw Logs |

## Agent 5 changes versus the 2026-12-25 assessment

Agent 5 did not convert dRPC, Validation Cloud, QuickNode, or Goldsky into guaranteed capacity.

- dRPC Free archive is documented No. Free-key Robinhood access remains conflicting. Free cutoff remains unknown.
- Validation Cloud documentation is stronger: archive at chain level, `2,000`-block logs, method weights. Free cutoff remains unknown. Unprobed.
- QuickNode remaining credits, expiry, and hard limits remain unconfirmed. Stay disabled.
- Goldsky remaining Starter credits and expiry remain unknown. Stay disabled.

Chainstack and Pinax RPC remain Agent 1 scope. No Agent 1 live-validation note was found in this pass.

## Graph Scaling overage

Agent 4 recorded Scaling overage `$3`/M processed blocks and `$175`/TiB as a paid reference. Use those rates only as labeled documented reference. They are not independently verified commercial terms and are not live-verified.

At `1,000` bytes/block, writer-rate history plus tip is `161,616,121` blocks and fits `500 GiB`. Same-month Scaling-only extraction would need `6,616,121` extra processed blocks, `$19.85` overage, `$119.85` total, if the paid reference later verifies.

## Capability-based routing, not adopted as a sequence change

Proposed routing after later approvals, without changing the engineering activation sequence:

1. Verification and fail-closed header checks: Alchemy Free, optional adapter.
2. Historical and near-head extraction: shared Substreams package on Graph, then Pinax only after live verification and non-overlapping ranges.
3. Supplemental RPC: Chainstack or Validation Cloud only after bounded probes confirm cutoff, archive, and methods.
4. dRPC, QuickNode, and Goldsky stay fail-closed.
5. Trading RPC stays isolated. Uniswap `6` RPS is not discovery capacity.

This routing is DISCUSSION REQUIRED. It does not reorder the ledger.
