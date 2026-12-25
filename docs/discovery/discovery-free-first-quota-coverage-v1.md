# Discovery free-first quota, health, and coverage v1

Local engineering only. Thresholds in this note are proposed evaluation defaults, not approved production settings.

## Existing versus new

Already present at `801de3a`:

- normalized adapters for Alchemy, QuickNode, Goldsky, and self-hosted stub
- capability contracts and routing profiles
- in-memory staging, replay, deduplication, reorg detection
- Alchemy CU budget helper
- Goldsky receipt-proof fail-closed behavior

Added in this pass:

- multi-unit quota ledger: compute units, requests, processed blocks, egress bytes, credits
- proposed 70/85/95/100 bands and P0–P4 runtime gating
- monthly reset, temporary credit expiry, concurrent reservations, restart recovery
- provider usage reports that may only increase local used
- isolated discovery and trading quota domains
- provider health and disconnect tracking
- capability-aware failover that preserves checkpoints
- independent historical and near-head coverage ledger
- freshness and completeness reporting with fail-closed downstream behavior
- fixture-only `graph-substreams` adapter

Durable PostgreSQL staging remains a later production approval. Local disposable staging is recorded in `docs/discovery/discovery-durable-ingest-staging-v1.md`. Production writer entrypoints remain unwired.

December 25 continuation added request-unit and usd-micro accounting. Pinax Free uses one shared $25 allowance for RPC, Substreams blocks, and egress. Independent `ProviderQuotaLedger` and `PinaxSharedQuotaLedger` construction for Pinax is refused; callers must use `sharedPinaxQuotaLedger()`. dRPC and Validation Cloud account documented 50M CU. Chainstack accounts documented 3M request units. These units are not interchangeable.

## Quota rules

- Missing hard limit: provider stays disabled.
- QuickNode, Goldsky, and Uniswap API remain disabled in the documented free-policy table until the owner confirms remaining credits and a hard cap.
- Local accounting is authoritative for cutoff.
- Duplicate accounts, key rotation, and public RPC fallback cannot bypass quotas.
- Discovery charges cannot draw from the trading budget, and trading charges cannot draw from the discovery budget.

## Coverage rules

- Historical and near-head checkpoints are independent.
- Cursor advancement is not proof of complete coverage.
- Gaps are recorded and cannot be overwritten by a later complete mark.
- A recorded gap can be recovered only through an explicit verified `recoverGap` path.
- Downstream operations fail closed when coverage is stale, gapped, incomplete, or unavailable.

## Runtime priorities

P0–P4 are scheduling priorities only. They do not reorder the engineering ledger.

If every eligible provider is exhausted, affected processing pauses, checkpoints stay put, gaps are recorded, and dependent operations fail closed.
