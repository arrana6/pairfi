# Integration recommendations for Agent 1

Analysis date: 2026-12-25. Agent 1 owns core ingestion and live RPC validation. This note does not change runtime routing, quota policy, or canonical writer code.

## Consume these dated facts

- Sizing heads remain finalized `144795056` and confirmed `144795048` from the 2026-12-23 inventory. Do not present them as a 2026-12-25 live head.
- Do not use fixture head `122049283` or pair count `44,783` as current. Current catalog is 498 V2 / 0 V3 / 1,586 V4.
- Live resumes remain V2 `122046229` and V4 `121787228`.
- Accepted Free live catch-up remains `859,427,280` CU. Independent reconstruction is `+120` CU and does not replace the accepted figure.
- Stay-live remains `350.625` CU/s getLogs-only and `827.22` CU/s full writer.

## Quota and coverage

- Keep CU, RU, requests, processed blocks, egress, and USD separate.
- Keep QuickNode and Goldsky disabled until hard limits exist.
- Keep dRPC, Validation Cloud, and Pinax fail-closed until bounded probes confirm cutoff and methods.
- Pinax Free is one shared `$25` ledger.
- Discovery and trading quota domains stay isolated.
- Cursor advancement is not completeness. Record gaps. Do not jump live cursors over unscanned trade or history gaps.
- Preserve these coverage-gap labels: live pool-discovery gap; uncovered prefixes from `121266000`; pre-`121266000` unproven; history cursors absent; V2 events cursor absent; V4 retention gap after `121514685`; liquidity unverified; candles retained-window only; V3 off; same-provider topic-scan residual risk.
- Current writer code accepts `DISCOVERY_RPC_CU_PER_SECOND`. Unset still returns 300. Catch-up note text that says the pacer has no override is stale. Do not lift limits in Agent 1 work.
- Offline scheduler records historical pause gaps. Near-head pause currently preserves the checkpoint without writing a near-head gap row. Later production wiring should record near-head gaps explicitly. That is DISCUSSION REQUIRED, not a runtime change now.

## Live validation, when later approved

Agent 1 live RPC validation should continue to use dedicated `DISCOVERY_RPC_URL`, chain 4663, and bounded request caps. This assessment does not authorize a new probe.

If a later PAYG probe is approved, record range, CU/s, archive depth, receipts, 429/cutoff behavior, and CU costs before any writer-limit discussion.

## Do not change in this pass

- Runtime routing
- Quota policy
- Canonical writer code
- Writer activation flags
- Engineering ledger sequence

Any capacity-driven change to activation order requires owner discussion before adoption.
