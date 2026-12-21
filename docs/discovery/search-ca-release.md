# DEXOMO search-only contract-address release

Template only. Do not push. Do not deploy. Do not enable `DISCOVERY_CA_CHAIN_LOOKUP` from this document.

The running dApp is not fixed until an approved release is deployed and live read-only contract identification is verified.

## Release identity

| Field | Value |
|---|---|
| Repository | `arrana6/pairfi` |
| Worktree | `/Users/arcrypto/Documents/Projects/pairfi-dexomo-search-ca-release` |
| Branch | `feat/dexomo-search-ca-release` |
| Base | `b23537ba547a8bd7f0966d447267c3b80ac4fe5e` |
| Search-only commit | `376737425572c2d805f660e14f4017815ad07fa0` |
| Current accepted HEAD | `61e51045080a41d4d570eca5786d5493f3ca5572` |
| Accepted Preview | `dpl_4oDknKT8JjzzRZfFGWmfgqheSpDM` |
| Follow-up | Default `/api/search` keeps contract identity when native search is unavailable |
| Writer / migrations | Not included |
| Feature gate default | `DISCOVERY_CA_CHAIN_LOOKUP` unset. Lookup stays off unless the value is exactly `1` |
| Discovery RPC | `DISCOVERY_RPC_URL` only. `ROBINHOOD_MAINNET_RPC_URL` and `PAIRFI_LIVE_RPC_URL` are not inherited |
| Public RPC fallback | Used only when `DISCOVERY_RPC_URL` is unset and `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED=1` |

## What this release does

Exact Robinhood Chain (4663) contract-address search can identify a deployed contract even when the Discovery index has no market. Identification does not prove liquidity, legitimacy, or trading eligibility. Only confirmed empty bytecode may produce `no_deployed_contract`. RPC failure stays `rpc_unavailable`.

With the gate off, `/api/search` and `/api/discovery/search` stay index-only and do not construct an RPC reader.

Contract identification on both routes shares one process-local guard: 4 concurrent lookups, 10 new uncached lookups per trusted client per minute, a 1,000-entry cache, single-flight for the same normalized chain and address, and no lookup queue. Successful identity is cached for 5 minutes, empty bytecode for 15 seconds, and transient failure for 5 seconds. Cached results keep the original block and timestamp and are labeled as cached. `/api/search` native results are not wrapped in the public search rate-limit bucket. These process-local counters are not a deployment-wide RPC cap.

A new uncached lookup must also receive shared admission before any RPC connection. Both search routes use that same boundary. Cache hits do not consume shared admission and keep the original observation timestamp. Missing store configuration, timeout, connection failure, malformed replies, and budget exhaustion deny the lookup. There is no memory fallback. Disabled lookup does not initialize the admission Redis client or an RPC reader.

Shared admission uses namespace `dexomo:discovery:rpc-admit:v1`, distinct from `pairfi:rl:` rate-limit keys. Production Lua uses Redis `TIME` and a rolling 60-second window. Application clocks do not choose the shared window. The first successful admit stores the budget fingerprint. A later instance with different lookup, call, concurrency, window, or lease settings is denied. Window counters are not reset on deploy or process restart. Overlapping Preview instances share the same budget. Keys do not contain RPC URLs or credentials.

Conservative starting budgets, pending live provider limits:

| Budget | Starting value | Scope |
|---|---|---|
| Lookup admissions | 20 / rolling 60s | Shared across instances |
| RPC call reservation | 6 per lookup, 120 / rolling 60s | Worst-case reservation; unused calls are not refunded |
| Distributed concurrency | 4 leases, 2s expiry | Shared leases with owner tokens |
| Local concurrency | 4 | Per isolate, secondary |
| Store timeout | 400 ms | Admit and release |
| Lease remaining before RPC | 800 ms | Local check after admit |

A fixed window keyed by application clocks could admit 20 lookups at the end of one window and 20 more at the start of the next, and clock skew could split instances onto different windows. The rolling Redis-time window removes those two bypasses. Adjacent 60-second periods can still each admit 20 lookups if the first period's admissions have aged out. Provider quotas that are not rolling must be approved separately.

These values are not a live-approved provider budget. This boundary does not protect the RPC provider from other applications. Process suspension after a lease expires can still leave an in-flight RPC request if the lookup already started. The local guard refuses to start RPC unless at least 800 ms of lease remain. That is not an absolute distributed concurrency guarantee.

Redis eviction, restart, or failover can drop counters, leases, or the budget fingerprint. After such an event the next successful admit can restore full capacity. A timed-out admit may still consume capacity if Redis applied the script after the caller gave up; the lookup still does not open RPC, and a late success is released when the reply arrives. Live activation stays blocked until the existing store is verified for persistence, `noeviction` or equivalent protection, Lua, and failover.

## Remaining activation blocker

Hosted Redis suitability remains blocked. The hosted `REDIS_URL` provider is unidentified. Local Redis 7.4.11 validation does not prove hosted suitability. A previous hosted environment listing was truncated, so the complete current hosted environment was not independently verified in that pass. This release preparation does not repeat that investigation.

Process-local protection is not distributed protection. Simulated fixture tests are not Redis integration tests. Public lookup activation remains blocked until the hosted store is verified and a live budget is approved. Any future restricted operator-only verification must have an enforced access restriction, not merely an operator instruction.

## Gate-off release manifest

This preparation is for a gate-off release only. Lookup stays disabled.

| Path | Role |
|---|---|
| `lib/discovery/ca-rpc-admission.ts` | Fail-closed shared admission, production Lua, Redis adapter |
| `lib/discovery/ca-lookup-guard.ts` | Process-local guard plus shared admission before RPC |
| `lib/discovery/ca-search-integration.ts` | Shared identity path for both search routes |
| `lib/discovery/ca-chain-lookup.ts` | Wiring note for shared admission |
| `lib/discovery/queries-local.ts` | Passes admission store through local search |
| `lib/home/search-identity.ts` | Admission denial copy; not an absence claim |
| `docs/discovery/search-ca-release.md` | Release, limits, and blockers |
| `scripts/validate-contract-lookup-guard.ts` | Guard fixtures with simulated admission |
| `scripts/validate-dapp-contract-search.ts` | dApp search fixtures with simulated admission |
| `scripts/validate-discovery-search-endpoints.ts` | Both routes, gate-off, admission denial |
| `scripts/validate-discovery-search-identity.ts` | Identity fixtures with simulated admission |
| `scripts/validate-discovery-rpc-admission.ts` | Simulated distributed admission checks |
| `scripts/validate-discovery-rpc-admission-redis.ts` | Real local Redis Lua checks |
| `scripts/validate-discovery-rpc-admission-redis-worker.ts` | Local Redis worker process |

Native search transport and indexer transport are outside this inventory.

Disabled lookup returns before admission. It does not initialize the admission Redis client or an RPC reader. `/api/discovery/search` still uses the existing public rate-limit path, which is separate from admission.

Redis restart, eviction, or failover can drop counters, leases, or the budget fingerprint and restore admission capacity. An expired lease can leave an already-started RPC request in flight. Those limitations remain even after a gate-off deploy.

## Gate-off Preview acceptance checklist

Each hosted step needs separate approval. This checklist does not enable lookup.

1. Keep `DISCOVERY_CA_CHAIN_LOOKUP` unset.
2. Keep `DISCOVERY_RPC_URL` unset.
3. Keep `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED` unset.
4. Confirm `CONTRACT_SEARCH_READER_CONFIGURED` remains `false`.
5. Deploy only the approved gate-off commit to Preview.
6. Confirm `/api/search` and `/api/discovery/search` return indexed markets.
7. Confirm exact-address search does not claim contract absence.
8. Confirm identity is absent or unread while the gate is off.
9. Confirm `readOnly: true` and `tradingEnabled: false`.
10. Confirm Production and monochrome are unchanged.
11. Do not treat this gate-off Preview as hosted Redis suitability proof.

## Offline validation

```bash
pnpm exec tsx scripts/validate-contract-identification.ts
pnpm exec tsx scripts/validate-discovery-search-identity.ts
pnpm exec tsx scripts/validate-dapp-contract-search.ts
pnpm exec tsx scripts/validate-discovery-search-endpoints.ts
pnpm exec tsx scripts/validate-contract-lookup-guard.ts
pnpm exec tsx scripts/validate-discovery-rpc-admission.ts
pnpm exec tsx scripts/validate-terminal-markets-phase2.ts
pnpm exec tsc --noEmit
git diff --check
```

These checks use fixtures and mocked RPC. They do not open a live chain socket, PostgreSQL, or a wallet. `validate-discovery-rpc-admission.ts` uses a simulated shared store. It is not a Redis integration test.

Real local Redis validation, when a disposable loopback instance is already running:

```bash
DISCOVERY_ADMIT_TEST_REDIS_URL=redis://127.0.0.1:16379 \
DISCOVERY_ADMIT_TEST_REDIS_CONTAINER=dexomo-rpc-admit-redis-test \
pnpm exec tsx scripts/validate-discovery-rpc-admission-redis.ts
```

That validator executes the production Lua scripts. It refuses a non-loopback URL and does not load hosted `REDIS_URL`.

## Operator sequence, later

Each step needs separate approval.

1. Commit and push the approved gate-off admission inventory only after separate approval. This document does not authorize that commit.
2. Create a Preview deployment of the approved commit. Keep `DISCOVERY_CA_CHAIN_LOOKUP` unset.
3. Confirm ordinary terminal and indexed-market search still work with the gate off.
4. Set a branch-specific Preview `DISCOVERY_RPC_URL` for the approved read-only Robinhood endpoint. Do not reuse or edit `PAIRFI_LIVE_RPC_URL`. Do not set `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED` unless public RPC is explicitly approved.
5. Keep lookup off until hosted Redis suitability and a live RPC budget are approved. The admission code is not that approval.
6. Set `DISCOVERY_CA_CHAIN_LOOKUP=1` on that Preview only after the aggregate boundary exists, or under a separately approved restricted verification mode with an enforced access restriction.
7. Live read-only verification: indexed market search, unindexed deployed contract identification, empty-bytecode absence, RPC failure distinct from absence, and `liquidityVerified: false`.
8. Production deploy and the same live checks only after Preview acceptance.

Hosted Discovery reads still need the existing `PAIRFI_DISCOVERY_API_URL` and bearer. Do not put `DISCOVERY_DATABASE_URL` on Vercel.

## Rollback

| Step | Action |
|---|---|
| 1 | Unset `DISCOVERY_CA_CHAIN_LOOKUP`. Search returns to index-only behavior without a code rollback. |
| 2 | If the deployment itself must be withdrawn, restore the accepted Preview `dpl_4oDknKT8JjzzRZfFGWmfgqheSpDM` of `61e51045080a41d4d570eca5786d5493f3ca5572`, or another accepted successor. Do not invent a deployment id. |
| 3 | Leave writer activation, migrations, and indexer processes unchanged. This release does not touch them. |
| 4 | Record the reverted deployment id and whether the gate was unset. |

## Safety locks

- `CONTRACT_SEARCH_READER_CONFIGURED` remains `false` in source.
- The reader allows only `eth_chainId`, `eth_blockNumber`, `eth_getCode`, and a 4-byte `eth_call`.
- Lookup budget: 800 ms, 6 calls, 1 in flight, 24,576 code bytes.
- Process-local lookup guard: 4 concurrent, 10 new uncached lookups per trusted client per minute, 1,000 cache entries. Secondary to shared admission.
- Shared admission reserves 6 RPC calls per lookup and denies new RPC work when the store is missing or fails. No memory fallback.
- Production admission uses Redis TIME, a rolling window, and a stored budget fingerprint. Application clock skew does not split the shared budget.
- Public lookup activation remains blocked until the shared store is verified and a live budget is approved.
- The reader refuses redirects and does not inherit `PAIRFI_LIVE_RPC_URL` or `ROBINHOOD_MAINNET_RPC_URL`.
- Identification never sets liquidity verification.
- This release does not enable contract scanning, head publication, or writer fencing.
