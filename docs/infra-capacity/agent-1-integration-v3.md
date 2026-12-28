# Integration recommendations for Agent 1 v3

Analysis date: **2026-12-28**. Agent 1 owns core ingestion and live RPC validation. This note does not change runtime routing, quota policy, or canonical writer code.

v1 recommendations remain in force. This supplement records the no-credit commercial change.

## Consume these dated facts

- Sizing heads remain finalized `144795056` and confirmed `144795048` from the 2026-12-23 inventory. Do not present them as a 2026-12-28 live head.
- Accepted Free live catch-up remains `859,427,280` CU. Stay-live remains `827.22` CU/s full writer.
- Alchemy partnership support and startup credits are unavailable. Do not plan around them.
- Alchemy may remain an optional RPC adapter. PAYG is an optional comparison after a later paid probe.

## Quota and coverage

- Keep CU, RU, requests, processed blocks, egress, and USD separate.
- Count only verified capacity in guaranteed coverage.
- Keep Pinax, dRPC, Validation Cloud, QuickNode, and Goldsky fail-closed until bounded probes confirm cutoff and methods.
- Graph Free remains a documented quota with an unverified stream.
- Shared Substreams package `dexomo-discovery-filtered-v1` is offline-tested only.
- Discovery and trading quota domains stay isolated.
- Cursor advancement is not completeness. Record gaps.

## Do not change in this pass

- Runtime routing
- Quota policy
- Canonical writer code
- Writer activation flags
- Engineering ledger sequence

Any capacity-driven change to activation order requires owner discussion before adoption.
