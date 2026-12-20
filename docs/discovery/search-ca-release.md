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
| Follow-up | Default `/api/search` keeps contract identity when native search is unavailable |
| Writer / migrations | Not included |
| Feature gate default | `DISCOVERY_CA_CHAIN_LOOKUP` unset. Lookup stays off unless the value is exactly `1` |
| Discovery RPC | `DISCOVERY_RPC_URL` only. `ROBINHOOD_MAINNET_RPC_URL` and `PAIRFI_LIVE_RPC_URL` are not inherited |
| Public RPC fallback | Used only when `DISCOVERY_RPC_URL` is unset and `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED=1` |

## What this release does

Exact Robinhood Chain (4663) contract-address search can identify a deployed contract even when the Discovery index has no market. Identification does not prove liquidity, legitimacy, or trading eligibility. Only confirmed empty bytecode may produce `no_deployed_contract`. RPC failure stays `rpc_unavailable`.

With the gate off, `/api/search` and `/api/discovery/search` stay index-only and do not construct an RPC reader.

Contract identification on both routes shares one process-local guard: 4 concurrent lookups, 10 new uncached lookups per trusted client per minute, a 1,000-entry cache, single-flight for the same normalized chain and address, and no lookup queue. Successful identity is cached for 5 minutes, empty bytecode for 15 seconds, and transient failure for 5 seconds. Cached results keep the original block and timestamp and are labeled as cached. `/api/search` native results are not wrapped in the public search rate-limit bucket. These process-local counters are not a deployment-wide RPC cap.

## Remaining activation blocker

Deployment-wide aggregate RPC protection is not established. Existing `REDIS_URL` metadata was discovered on the hosted project, but its value, connectivity, capacity, and suitability have not been verified. Process-local protection is not distributed protection. Public lookup activation remains blocked until an effective aggregate boundary is established. Any future restricted operator-only verification must have an enforced access restriction, not merely an operator instruction.

## Offline validation

```bash
pnpm exec tsx scripts/validate-contract-identification.ts
pnpm exec tsx scripts/validate-discovery-search-identity.ts
pnpm exec tsx scripts/validate-dapp-contract-search.ts
pnpm exec tsx scripts/validate-discovery-search-endpoints.ts
pnpm exec tsx scripts/validate-contract-lookup-guard.ts
pnpm exec tsx scripts/validate-terminal-markets-phase2.ts
pnpm exec tsc --noEmit
git diff --check
```

These checks use fixtures and mocked RPC. They do not open a live chain socket, PostgreSQL, or a wallet.

## Operator sequence, later

Each step needs separate approval.

1. Push `feat/dexomo-search-ca-release` after the identity-fix commit is approved for release.
2. Create a Preview deployment of the approved commit. Keep `DISCOVERY_CA_CHAIN_LOOKUP` unset.
3. Confirm ordinary terminal and indexed-market search still work with the gate off.
4. Set a branch-specific Preview `DISCOVERY_RPC_URL` for the approved read-only Robinhood endpoint. Do not reuse or edit `PAIRFI_LIVE_RPC_URL`. Do not set `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED` unless public RPC is explicitly approved.
5. Establish an effective deployment-wide aggregate RPC boundary, or keep lookup off. Do not treat process-local counters as that boundary.
6. Set `DISCOVERY_CA_CHAIN_LOOKUP=1` on that Preview only after the aggregate boundary exists, or under a separately approved restricted verification mode with an enforced access restriction.
7. Live read-only verification: indexed market search, unindexed deployed contract identification, empty-bytecode absence, RPC failure distinct from absence, and `liquidityVerified: false`.
8. Production deploy and the same live checks only after Preview acceptance.

Hosted Discovery reads still need the existing `PAIRFI_DISCOVERY_API_URL` and bearer. Do not put `DISCOVERY_DATABASE_URL` on Vercel.

## Rollback

| Step | Action |
|---|---|
| 1 | Unset `DISCOVERY_CA_CHAIN_LOOKUP`. Search returns to index-only behavior without a code rollback. |
| 2 | If the deployment itself must be withdrawn, restore the previous accepted dApp deployment of `b23537ba547a8bd7f0966d447267c3b80ac4fe5e` or another accepted successor. Do not invent a deployment id. |
| 3 | Leave writer activation, migrations, and indexer processes unchanged. This release does not touch them. |
| 4 | Record the reverted deployment id and whether the gate was unset. |

## Safety locks

- `CONTRACT_SEARCH_READER_CONFIGURED` remains `false` in source.
- The reader allows only `eth_chainId`, `eth_blockNumber`, `eth_getCode`, and a 4-byte `eth_call`.
- Lookup budget: 800 ms, 6 calls, 1 in flight, 24,576 code bytes.
- Process-local lookup guard: 4 concurrent, 10 new uncached lookups per trusted client per minute, 1,000 cache entries. Not a deployment-wide RPC boundary.
- Public lookup activation remains blocked until an effective aggregate RPC boundary is established.
- The reader refuses redirects and does not inherit `PAIRFI_LIVE_RPC_URL` or `ROBINHOOD_MAINNET_RPC_URL`.
- Identification never sets liquidity verification.
- This release does not enable contract scanning, head publication, or writer fencing.
